import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Event, Thread
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from thermal import TemperatureGuard, ThermalPause, guarded_chat


class ThermalTests(unittest.TestCase):
    def test_3060_triggers_at_70_and_resumes_at_63(self):
        guard = TemperatureGuard()
        with patch("thermal.subprocess.run") as sample:
            for temp, expected in [(69, True), (70, False), (64, False), (63, True)]:
                sample.return_value = SimpleNamespace(stdout=f"RTX 3060, {temp}\nRTX 3070 Ti, 54")
                self.assertEqual(guard.check(), expected)

    def test_other_gpu_threshold_and_unavailable_reading(self):
        guard = TemperatureGuard()
        with patch("thermal.subprocess.run") as sample:
            for reading, expected in [("RTX 3070 Ti, 76", False), ("RTX 3070 Ti, 69", True),
                                      ("RTX 3060, N/A", False), ("", False)]:
                sample.return_value = SimpleNamespace(stdout=reading)
                self.assertEqual(guard.check(), expected)

    def test_interrupts_generation_during_warmup(self):
        entered = Event()
        release = Event()
        payloads = []

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                payloads.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
                entered.set()
                release.wait(5)

        with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            guard = Mock(interval=0.1, reason="RTX 3060 a 70 °C")
            count = iter([True, False])

            def check():
                if not (safe := next(count, False)):
                    entered.wait(2)
                return safe

            guard.check.side_effect = check
            try:
                with self.assertRaisesRegex(ThermalPause, "RTX 3060"):
                    guarded_chat(f"http://127.0.0.1:{server.server_port}/api/chat",
                                 "prueba", [], guard, Path("archivo-que-no-existe"))
                self.assertTrue(entered.is_set())
                self.assertEqual(payloads[0]["keep_alive"], 0)
                self.assertNotIn("num_gpu", payloads[0]["options"])
            finally:
                release.set()
                server.shutdown()
                thread.join()


if __name__ == "__main__":
    unittest.main()
