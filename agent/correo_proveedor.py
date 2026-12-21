"""Adaptador de correo local de Clara. El proceso solo recibe JSON por stdin."""
import base64
import hashlib
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
import imaplib
import json
import os
import re
import smtplib
import ssl
import sys

LIMIT=512*1024


def endpoint(value):
    if not isinstance(value,str) or not re.fullmatch(r"[A-Za-z0-9.-]{4,253}",value) or "." not in value:
        raise ValueError("Host de correo inválido.")
    return value


def mailbox(value):
    if not isinstance(value,str) or not re.fullmatch(r"[A-Za-z0-9 _./-]{1,100}",value):
        raise ValueError("Carpeta de correo inválida.")
    return '"'+value+'"'


def select_mailbox(session, config):
    session.login(config["user"],config["password"])
    state,_=session.select(mailbox(config.get("mailbox","INBOX")),readonly=True)
    if state!="OK":
        raise ValueError("Carpeta inaccesible.")
    _,record=session.response("UIDVALIDITY")
    if not record or not isinstance(record[-1],bytes) or not re.fullmatch(rb"[0-9]{1,12}",record[-1]):
        raise ValueError("La identidad del buzón no es verificable.")
    return record[-1].decode("ascii")


def read_uid(session, uid):
    if isinstance(uid,str):
        uid=uid.encode("ascii")
    if not re.fullmatch(rb"[0-9]{1,12}",uid):
        raise ValueError("UID de correo inválido.")
    state,rows=session.uid("FETCH",uid,"(UID RFC822.SIZE BODY.PEEK[]<0."+str(LIMIT)+">)")
    record=next((row for row in rows if isinstance(row,tuple)),None)
    if state!="OK" or record is None:
        return None
    info,data=record
    size=re.search(rb"RFC822.SIZE (\d+)",info)
    found=re.search(rb"\bUID (\d+)",info)
    if size is None or found is None or found[1]!=uid or int(size[1])>LIMIT or int(size[1])!=len(data):
        return None
    return BytesParser(policy=policy.default).parsebytes(data)


def attached(message):
    for i,part in enumerate(message.iter_attachments()):
        if i>=12:
            break
        name=part.get_filename()
        data=part.get_payload(decode=True)
        if not isinstance(name,str) or not name or len(name)>120 or re.search(r"[\\/\x00-\x1f]",name):
            continue
        if isinstance(data,bytes) and 1<=len(data)<=160*1024:
            yield {"part":i,"name":name,"size":len(data),"sha256":hashlib.sha256(data).hexdigest()},data


def attachment(config, data):
    with imaplib.IMAP4_SSL(endpoint(config["imap"]),ssl_context=ssl.create_default_context(),timeout=8) as session:
        if select_mailbox(session,config)!=data["validity"]:
            raise ValueError("Cambió el buzón.")
        message=read_uid(session,data["uid"])
        if message is not None:
            for info,content in attached(message):
                if info["part"]==data["part"] and info["sha256"]==data["sha256"]:
                    return {**info,"base64":base64.b64encode(content).decode("ascii")}
    raise ValueError("No se confirmó el adjunto exacto.")


def read(config, count):
    result=[]
    with imaplib.IMAP4_SSL(endpoint(config["imap"]),ssl_context=ssl.create_default_context(),timeout=8) as session:
        validity=select_mailbox(session,config)
        state,ids=session.uid("SEARCH",None,"ALL")
        if state!="OK":
            raise ValueError("Búsqueda no confirmada.")
        for uid in reversed(ids[0].split()[-count:]):
            message=read_uid(session,uid)
            if message is None:
                continue
            body=message.get_body(preferencelist=("plain",))
            result.append({"uid":uid.decode("ascii"),"validity":validity,"subject":str(message["Subject"] or "")[:200],
              "sender":str(message["From"] or "")[:250],"date":str(message["Date"] or "")[:120],
              "text":body.get_content(errors="replace")[:6000] if body else "",
              "attachments":[info for info,_ in attached(message)]})
    return result


def send(config, draft):
    msg=EmailMessage()
    msg["From"]=config["user"]
    msg["To"]=draft["to"]
    msg["Subject"]=draft["subject"]
    msg["Message-ID"]=f"<{draft['id']}@clara.local>"
    msg.set_content(draft["text"])
    with smtplib.SMTP_SSL(endpoint(config["smtp"]),context=ssl.create_default_context(),timeout=8) as session:
        session.login(config["user"],config["password"])
        denied=session.send_message(msg,from_addr=config["user"],to_addrs=[draft["to"]])
        if denied:
            raise OSError("El proveedor rechazó la entrega.")
    return {"receipt":str(msg["Message-ID"])}


if __name__=="__main__":
    try:
        data=json.loads(sys.stdin.buffer.read(65*1024))
        account=json.loads(os.environ["CLARA_P02_MAIL_ACCOUNTS"])[data["project"]]
        action=data["action"]
        if action=="read":
            result=read(account,data["count"])
        elif action=="attachment":
            result=attachment(account,data)
        elif action=="send":
            result=send(account,data["draft"])
        else:
            raise ValueError("Acción de correo inválida.")
        print(json.dumps(result,ensure_ascii=True))
    except (OSError,ValueError,KeyError,imaplib.IMAP4.error,smtplib.SMTPException):
        print('{"provider_error":true}')
        raise SystemExit(1)
