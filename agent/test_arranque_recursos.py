import unittest

from arranque_recursos import recover_at_start


class StartupRecoveryTests(unittest.TestCase):
    def test_recovery_requires_no_other_consumer_and_rechecks_expired_identity(self):
        calls=[]
        def wire(url,body=None,token=None):
            calls.append((url,body))
            if body is None:return {"state":"requires_verification","lane":"inference","expires":17}
            if url.endswith("/recover"):return {"reservation":{"lease":"verified"}}
            return {"ok":True}
        safe=lambda _url:{"studioActive":False,"inferenceActive":False,"models":[]}
        self.assertFalse(recover_at_start("api","ollama","owner","agent",exchange=wire,telemetry=safe,alone=lambda:False))
        self.assertEqual(len(calls),1)
        self.assertTrue(recover_at_start("api","ollama","owner","agent",exchange=wire,telemetry=safe,alone=lambda:True))
        self.assertEqual(calls[-2][1]["expectedExpires"],17)
        self.assertEqual(calls[-1][1]["lease"],"verified")

    def test_never_recovers_when_a_runner_is_present(self):
        calls=[]
        def wire(url,body=None,token=None):
            calls.append(url)
            return {"state":"requires_verification","lane":"inference","expires":17}
        self.assertFalse(recover_at_start("api","ollama","owner","agent",exchange=wire,
            telemetry=lambda _url:{"studioActive":False,"inferenceActive":False,"models":["active"]},alone=lambda:True))
        self.assertEqual(calls,["api/api/resources"])
