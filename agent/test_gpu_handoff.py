import unittest
from unittest.mock import patch,Mock
import gpu_handoff as handoff

BASE={"models":[],"gpus":[{"id":"gpu","freeMiB":10000}],"studioActive":False}
def sample(models=(),active=False,free=10000):
    return {"models":list(models),"gpus":[{"id":"gpu","freeMiB":free}],"studioActive":active}
class HandoffTest(unittest.TestCase):
    def setUp(self):
        self.lease={"lease":"test","baseline":BASE,"owned":["owned"]}
    def test_unloads_owned_then_verifies_actual_free_space(self):
        with patch.object(handoff,"sample",side_effect=[sample(["owned"],free=3000),sample()]),patch.object(handoff,"local_json",return_value={"ok":True}) as api:
            self.assertTrue(handoff.release("http://127.0.0.1:8787","secret","http://127.0.0.1:11434",self.lease))
            self.assertEqual(api.call_args_list[0].args[1],{"model":"owned","keep_alive":0})
    def test_active_render_and_unexpected_runner_block_release(self):
        for state in (sample(active=True),sample(["someone-else"])):
            with patch.object(handoff,"sample",return_value=state),patch.object(handoff,"local_json") as api:
                self.assertFalse(handoff.release("api","secret","ollama",self.lease))
                api.assert_not_called()
    def test_failed_unload_cannot_release(self):
        with patch.object(handoff,"sample",return_value=sample(["owned"],free=3000)),patch.object(handoff,"local_json",side_effect=OSError) as api:
            with self.assertRaises(OSError):handoff.release("api","secret","ollama",self.lease)
            self.assertEqual(api.call_count,1)
    def test_ps_empty_without_memory_recovery_cannot_release(self):
        with patch.object(handoff,"sample",return_value=sample(free=2000)),patch.object(handoff,"local_json") as api,patch.object(handoff.time,"sleep"):
            self.assertFalse(handoff.release("api","secret","ollama",self.lease))
            api.assert_not_called()
