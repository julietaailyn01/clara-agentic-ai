import unittest
from economia import unit_economics


class EconomicsTests(unittest.TestCase):
    def test_deterministic_break_even_and_rounding(self):
        result=unit_economics("Precio: ARS 12.000,50; costo variable por unidad: ARS 5.500; costos fijos: ARS 35.000")
        self.assertEqual(result["margen_unitario"], "6500.50")
        self.assertEqual(result["unidades_equilibrio_redondeadas_hacia_arriba"], "6")

    def test_mixed_currencies_and_duplicates_are_not_assumed(self):
        self.assertIsNone(unit_economics("precio: USD 75; costo variable unitario: ARS 9; costo fijo: 30"))
        self.assertIsNone(unit_economics("precio: 10; precio: 12; costo variable por unidad: 9; costo fijo: 30"))

    def test_nonpositive_contribution(self):
        result=unit_economics("precio: 8; costo variable por unidad: 9; costo fijo: 30")
        self.assertEqual(result["margen_unitario"], "-1")
        self.assertIsNone(result["unidades_equilibrio_redondeadas_hacia_arriba"])

    def test_capacity_is_a_ceiling_not_a_demand_estimate(self):
        result=unit_economics("Precio por unidad: ARS 35.000; costo variable unitario: ARS 20.000; costos fijos mensuales: ARS 900.000. Capacidad para 50 reparaciones.")
        self.assertEqual(result["unidades_equilibrio_redondeadas_hacia_arriba"],"60")
        self.assertEqual(result["resultado_a_capacidad_maxima"],"-150000")
        self.assertFalse(result["equilibrio_dentro_de_capacidad"])

    def test_review_ignores_claims_that_contradict_tool_evidence(self):
        from economia import review_decision
        result=unit_economics("Precio: ARS 35.000; costo variable unitario: ARS 20.000; costos fijos mensuales: ARS 900.000. Capacidad para 50 reparaciones.")
        rendered=review_decision(result,'{"outlook":"viable","priority":["La demanda asegurada es 80"]}')
        self.assertIn("El equilibrio queda fuera de esa capacidad.",rendered)
        self.assertIn("150000",rendered)
        self.assertNotIn("demanda asegurada",rendered)
        self.assertIn("38000.00",review_decision(result,'{"outlook":"capacidad_insuficiente","priority":["ajustar_precio"]}'))
