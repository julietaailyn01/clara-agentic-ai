import json
import unittest
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from unittest.mock import Mock
from thermal import guarded_chat

class InferenceContract(unittest.TestCase):
    def run_case(self, rows, observed):
        sent=[]
        class Local(BaseHTTPRequestHandler):
            def do_POST(self):
                sent.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
                payload=b''.join(json.dumps(row).encode()+b'\n' for row in rows)
                self.send_response(200)
                self.send_header("Content-Length",str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
            def log_message(self,*args):pass
        with ThreadingHTTPServer(("127.0.0.1",0),Local) as server:
            Thread(target=server.serve_forever,daemon=True).start()
            try:
                result=guarded_chat(f"http://127.0.0.1:{server.server_port}/api/chat","ficticio",[{"content":"consulta"}],
                   Mock(check=Mock(return_value=True),interval=0.1),Path("pause-inexistente"),
                   keep_alive="30s",context=4096,observe=observed.append)
            finally:server.shutdown()
        return result,sent
    def test_stream_timing_and_supported_configuration(self):
        events=[]
        value,sent=self.run_case([{"message":{"content":"hola"}},{"done":True,"done_reason":"stop","eval_count":1}],events)
        self.assertEqual(value,"hola")
        self.assertEqual(sent[0]["keep_alive"],"30s")
        self.assertEqual(sent[0]["options"]["num_ctx"],4096)
        self.assertEqual(events[0]["result"],"done")
        self.assertIsInstance(events[0]["firstMs"],int)
        self.assertNotIn("consulta",str(events))
    def test_fails_closed_on_partial_output_and_thinking_without_final(self):
        for rows in ([{"message":{"content":"parte"}},{"done":True,"done_reason":"length"}],
                     [{"message":{"thinking":"pensamiento"}},{"done":True,"done_reason":"stop"}]):
            events=[]
            with self.assertRaises(OSError):self.run_case(rows,events)
            self.assertEqual(events[0]["result"],"failed")

class AdaptiveContext(unittest.TestCase):
    def test_long_history_preserves_query_and_relevant_memory(self):
        from clara_agent import fit_adaptive, prompt
        context={"profile":{"name":"Clara","project":"Dirección"},"operator":{"name":"Demo Operator"},
          "capabilities":["analizar"],"companies":[{"name":"Empresa ficticia","description":"Proyecto"}],
          "memories":[{"title":"Prioridad","text":"rentabilidad"}],
          "recent":[{"text":"consulta "*100,"answer":"respuesta "*100} for _ in range(8)]}
        query="¿Qué sabés de mis empresas y cuáles son mis prioridades?"
        result,capacity=fit_adaptive(prompt(context)+[{"role":"user","content":query}],590)
        self.assertEqual(result[-1]["content"],query)
        self.assertIn("rentabilidad",str(result))
        self.assertLess(len(result),19)
        self.assertLessEqual(capacity,8192)
        self.assertNotIn("_optional",str(result))
