from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from correo_local import read_message


class MailTests(unittest.TestCase):
    def test_html_and_attachment_are_passive(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "mail.eml"
            path.write_bytes(
                b"From: owner@example.test\r\nSubject: Revisar\r\n"
                b"Content-Type: multipart/mixed; boundary=X\r\n\r\n"
                b"--X\r\nContent-Type: text/html\r\n\r\n<script>active</script>\r\n"
                b"--X\r\nContent-Type: application/octet-stream\r\n"
                b"Content-Disposition: attachment; filename=sample.bin\r\n\r\nbytes\r\n--X--\r\n"
            )
            record = read_message(path)
            self.assertEqual(record["texto_no_confiable"], "")
            self.assertEqual(record["adjuntos"], [{"nombre": "sample.bin", "tipo_declarado": "application/octet-stream"}])
