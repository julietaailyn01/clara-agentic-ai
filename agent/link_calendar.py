"""OAuth de Google Calendar con PKCE y retorno a loopback."""
import argparse
import base64
import hashlib
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import secrets
import time
from urllib import parse, request

SCOPE = "https://www.googleapis.com/auth/calendar.events.owned"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("oauth_json", type=Path)
    parser.add_argument("--calendar", default="primary")
    args = parser.parse_args()
    client = json.loads(args.oauth_json.read_text(encoding="utf-8-sig"))["installed"]
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    state = secrets.token_urlsafe(24)
    captured = {}

    class Callback(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_GET(self):
            target = parse.urlsplit(self.path)
            params = parse.parse_qs(target.query)
            valid = target.path == "/" and params.get("state") == [state] and bool(params.get("code"))
            if valid:
                captured["code"] = params["code"][0]
            self.send_response(200 if valid else 400)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.end_headers()
            self.wfile.write(("Autorización recibida. Volvé a Clara." if valid else "Autorización inválida.").encode())

    with HTTPServer(("127.0.0.1", 0), Callback) as server:
        redirect = f"http://127.0.0.1:{server.server_port}/"
        params = dict(client_id=client["client_id"], redirect_uri=redirect, scope=SCOPE,
                      response_type="code", access_type="offline", prompt="consent",
                      state=state, code_challenge=challenge, code_challenge_method="S256")
        print("Abrí este enlace en tu navegador y autorizá Calendar:", flush=True)
        print("https://accounts.google.com/o/oauth2/v2/auth?"+parse.urlencode(params), flush=True)
        deadline = time.monotonic()+180
        server.timeout = 2
        while not captured and time.monotonic()<deadline:
            server.handle_request()
    if not captured:
        raise SystemExit("No se completó el consentimiento.")
    exchange = dict(client_id=client["client_id"], client_secret=client["client_secret"],
                    redirect_uri=redirect, grant_type="authorization_code",
                    code=captured["code"], code_verifier=verifier)
    token_request = request.Request("https://oauth2.googleapis.com/token", data=parse.urlencode(exchange).encode())
    with request.urlopen(token_request, timeout=12) as response:
        token = json.load(response)
    if not token.get("refresh_token") or SCOPE not in token.get("scope","").split():
        raise SystemExit("Google no devolvió el permiso y token esperados.")
    selected=request.Request("https://www.googleapis.com/calendar/v3/calendars/"+
                             parse.quote(args.calendar,safe="")+"/events?maxResults=1&fields=kind",
                             headers={"Authorization":"Bearer "+token["access_token"]})
    with request.urlopen(selected,timeout=12) as response:
        if json.load(response).get("kind")!="calendar#events":
            raise SystemExit("No pude verificar acceso al calendario elegido.")
    values = dict(CLARA_GOOGLE_CLIENT_ID=client["client_id"], CLARA_GOOGLE_CLIENT_SECRET=client["client_secret"],
                  CLARA_GOOGLE_REFRESH_TOKEN=token["refresh_token"], CLARA_GOOGLE_CALENDAR_ID=args.calendar)
    path = Path(__file__).resolve().parent.parent / ".env"
    lines = path.read_text(encoding="utf-8-sig").splitlines() if path.exists() else []
    content = [line for line in lines if line.split("=",1)[0].strip() not in values]
    for key,value in values.items():
        if not value or "\r" in value or "\n" in value:
            raise SystemExit("Configuración OAuth inválida.")
        content.append(key+"="+value)
    temp = path.with_name(".env.calendar.tmp")
    with temp.open("x",encoding="utf-8") as stream:
        stream.write("\n".join(content)+"\n")
    temp.replace(path)
    print("Google Calendar vinculado. Reiniciá el servicio y usá /calendar-reintentar.",flush=True)


if __name__=="__main__":
    try:
        main()
    except (ValueError, KeyError, OSError):
        raise SystemExit("No pude autorizar el calendario. Revisá el cliente de escritorio, los permisos y la conexión.") from None
