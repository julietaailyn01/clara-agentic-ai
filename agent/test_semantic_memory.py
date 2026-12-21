import unittest
from unittest.mock import Mock
from semantic_memory import rerank

class SemanticMemoryTests(unittest.TestCase):
    def test_ranks_only_provided_candidates_and_uses_local_cpu(self):
        exchange=Mock(return_value={"embeddings":[[1,0],[0,1],[1,0]]})
        guard=Mock(check=Mock(return_value=True))
        candidates=[{"title":"otro","text":"texto ficticio"},{"title":"coincide","text":"dato"}]
        self.assertEqual(rerank(exchange,"http://127.0.0.1:11434","consulta",candidates,guard),candidates[1:])
        endpoint,payload=exchange.call_args.args
        self.assertEqual(endpoint,"http://127.0.0.1:11434/api/embed")
        self.assertEqual(payload["keep_alive"],0)
        self.assertEqual(payload["options"]["num_gpu"],0)
    def test_rejects_remote_and_skips_when_thermal_blocks(self):
        exchange=Mock()
        guard=Mock(check=Mock(return_value=False))
        with self.assertRaises(ValueError):
            rerank(exchange,"https://example.test","consulta",[],guard)
        self.assertEqual(rerank(exchange,"http://127.0.0.1:11434","consulta",[{}],guard),[])
        exchange.assert_not_called()
if __name__=="__main__":
    unittest.main()
