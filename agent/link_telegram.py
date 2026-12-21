"""Vincula un bot dedicado en un chat privado mediante un código de un solo uso."""
from getpass import getpass
from pathlib import Path
import json
import re
import secrets
import time
from urllib import request
from urllib.error import HTTPError


def call(token, method, **payload):
    headers = {"Content-Type":"application/json"}
    url = "https://api.telegram.org/bot" + token + "/" + method
    try:
        with request.urlopen(request.Request(url, data=json.dumps(payload).encode(), headers=headers), timeout=18) as response:
            body = json.load(response)
        if body.get("ok"):
            return body["result"]
    except HTTPError as exc:
        raise RuntimeError(f"Telegram devolvió el código HTTP {exc.code}.") from None
    except OSError:
        raise RuntimeError("No pude conectarme a Telegram.") from None
    raise RuntimeError("Telegram rechazó la operación.")


def save(token, user, chat):
    path = Path(__file__).resolve().parent.parent / ".env"
    values = {"CLARA_TELEGRAM_TOKEN":token,"CLARA_TELEGRAM_USER":str(user),"CLARA_TELEGRAM_CHAT":str(chat),"CLARA_TELEGRAM_MODE":"polling"}
    lines = path.read_text(encoding="utf-8-sig").splitlines() if path.exists() else []
    kept = [line for line in lines if line.split("=",1)[0].strip() not in values]
    output = "\n".join(kept + [key+"="+value for key,value in values.items()]) + "\n"
    temporary = path.with_name(".env.telegram.tmp")
    with temporary.open("x", encoding="utf-8") as file:
        file.write(output)
    temporary.replace(path)


def main():
    token = getpass("Token de BotFather (no se muestra): ").strip()
    if not re.fullmatch(r"\d{5,20}:[A-Za-z0-9_-]{20,100}",token):
        raise RuntimeError("El formato del token no es válido.")
    bot = call(token,"getMe")
    username = bot.get("username") or next(iter(bot.get("active_usernames",[])),"")
    if not re.fullmatch(r"[A-Za-z0-9_]{5,64}",username):
        raise RuntimeError("No pude obtener el nombre del bot.")
    if call(token,"getWebhookInfo").get("url"):
        raise RuntimeError("Ese bot ya tiene webhook. Usá un bot dedicado a Clara o conservá su integración existente.")
    code = secrets.token_urlsafe(18)
    url = f"https://t.me/{username}?start={code}"
    print("Abrí este enlace en tu Telegram y tocá Iniciar. El código vence en 3 minutos.",flush=True)
    print(url,flush=True)
    # El enlace queda visible para que el propietario lo abra en su propia sesión.
    offset = 0
    end = time.monotonic() + 180
    while time.monotonic() < end:
        updates = call(token,"getUpdates",offset=offset,timeout=10,allowed_updates=["message"])
        for update in updates:
            offset = max(offset,update["update_id"]+1)
            message = update.get("message",{})
            user = message.get("from",{})
            if message.get("chat",{}).get("type") == "private" and user.get("id") and not user.get("is_bot") and message.get("text") == "/start "+code:
                save(token,user["id"],message["chat"]["id"])
                print(f"@{username} vinculado al chat privado. Reiniciá el panel y enviá /ayuda.")
                return
    raise RuntimeError("El código venció. Volvé a ejecutar la vinculación.")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError,ValueError,FileExistsError) as exc:
        raise SystemExit(str(exc)) from None
    except KeyboardInterrupt:
        raise SystemExit("Vinculación cancelada.") from None
