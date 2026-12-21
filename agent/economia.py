"""Cálculos locales a partir de montos inequívocos del turno actual."""
import json
from decimal import Decimal, ROUND_CEILING, ROUND_FLOOR
import re
import unicodedata

FIELDS = {
    "precio": r"precio(?:\s+(?:unitario|por unidad))?",
    "variable": r"costos?\s+variables?\s+(?:unitarios?|por unidad)",
    "fijo": r"costos?\s+fijos?(?:\s+mensuales?)?",
}
AMOUNT = r"(?:\d{1,3}(?:\.\d{3})+|\d{1,9})(?:,\d{1,2})?"


def unit_economics(text):
    normalized = "".join(c for c in unicodedata.normalize("NFD", text.lower())
                         if unicodedata.category(c) != "Mn")
    values = {}
    currencies = set()
    for key, pattern in FIELDS.items():
        matches = re.findall(r"\b" + pattern + r"\s*(?:=|:|es\s+de|son\s+de|de)\s*"
                             r"(?:(ars|usd|eur|\$)\s*)?(" + AMOUNT + r")(?![\d%\w]|[.,]\d|\s+(?:mil(?:l[oó]n(?:es)?)?|bill[oó]n(?:es)?)\b)", normalized)
        if len(matches) != 1:
            return None
        currency, value = matches[0]
        if currency:
            currencies.add(currency)
        values[key] = Decimal(value.replace(".", "").replace(",", "."))
    if len(currencies) > 1 or values["precio"] <= 0:
        return None
    contribution = values["precio"] - values["variable"]
    threshold = ((values["fijo"] / contribution).to_integral_value(rounding=ROUND_CEILING)
                 if contribution > 0 else None)
    result = {
        "datos_explicitos": {key: str(value) for key, value in values.items()},
        "moneda_declarada": next(iter(currencies), None),
        "margen_unitario": str(contribution),
        "unidades_equilibrio_redondeadas_hacia_arriba": str(threshold) if threshold is not None else None,
        "supuestos": "Los costos fijos y las unidades corresponden al mismo período. Los montos son comparables.",
    }

    capacity=re.findall(r"\bcapacidad(?: maxima)?\s*(?:para|de|:)\s*(\d{1,6})(?![\d.,])",normalized)
    if len(capacity)==1:
        maximum=int(capacity[0])
        result["capacidad_maxima_declarada"]=maximum
        result["resultado_a_capacidad_maxima"]=str(contribution*maximum-values["fijo"])
        result["equilibrio_dentro_de_capacidad"]=threshold is not None and threshold<=maximum
    return result


def evidence_text(calculation):
    margin=calculation["margen_unitario"].replace(".",",")
    units=calculation["unidades_equilibrio_redondeadas_hacia_arriba"]
    if units is None:
        threshold="No hay punto de equilibrio con ese margen unitario."
    else:
        threshold=f"El punto de equilibrio es {units} unidades en el período de los costos fijos."
    extra=""
    if "capacidad_maxima_declarada" in calculation:
        capacity=calculation["capacidad_maxima_declarada"]
        operating=calculation["resultado_a_capacidad_maxima"].replace(".",",")
        feasibility="" if calculation["equilibrio_dentro_de_capacidad"] else " El equilibrio queda fuera de esa capacidad."
        extra=f" A capacidad máxima ({capacity}), el resultado es {operating}.{feasibility}"
    return f"**Cálculo local con los datos del pedido.** Margen unitario: {margin}. {threshold}{extra} Supuesto: los montos son comparables y los costos fijos corresponden al período evaluado. La capacidad es un límite, no una estimación de demanda."


def decision_profile(calculation):
    """Valores derivados y alternativas condicionales con unidades comparables."""
    data = {key: Decimal(value) for key, value in calculation["datos_explicitos"].items()}
    limit = calculation.get("capacidad_maxima_declarada")
    threshold = calculation["unidades_equilibrio_redondeadas_hacia_arriba"]
    if threshold is None:
        outlook = "margen_no_positivo"
    elif limit is None:
        outlook = "capacidad_desconocida"
    elif calculation["equilibrio_dentro_de_capacidad"]:
        outlook = "capacidad_suficiente_demanda_desconocida"
    else:
        outlook = "capacidad_insuficiente"

    alternatives = (
        {"validar_costos": "Verificá el costo variable completo antes de ampliar ventas. Con un margen unitario negativo, vender más al precio actual aumenta la pérdida."}
        if outlook=="margen_no_positivo" else
        {"validar_demanda": "Medí pedidos confirmados durante el período y comparalos con el punto de equilibrio. Separá interés de ventas comprometidas."}
    )
    if limit is not None and limit > 0:
        price = (data["variable"] + data["fijo"] / limit).quantize(Decimal("0.01"), rounding=ROUND_CEILING)
        ceiling = (data["precio"] * limit - data["fijo"]) / limit
        alternatives["ajustar_precio"] = (
            f"Contrastá un precio mínimo de {price} por unidad si lográs vender a capacidad máxima. "
            "Probá la disposición a pagar antes de contar con ese ingreso."
        )
        if ceiling >= 0:
            ceiling = ceiling.quantize(Decimal("0.01"), rounding=ROUND_FLOOR)
            alternatives["reducir_variable"] = (
                f"Presupuestá un costo variable de hasta {ceiling} por unidad si el precio y el volumen máximo se sostienen."
            )
        operating = Decimal(calculation["resultado_a_capacidad_maxima"])
        if operating < 0 and -operating <= data["fijo"]:
            alternatives["reducir_fijo"] = (
                f"Buscá ahorros fijos de al menos {-operating} por período si vendés a capacidad máxima con el margen actual."
            )
        if threshold is not None and int(threshold) > limit:
            alternatives["ampliar_capacidad"] = (
                f"Evaluá agregar {int(threshold)-limit} unidades de capacidad por período. Recalculá el equilibrio "
                "si ampliar la capacidad cambia los costos."
            )
    elif "validar_costos" not in alternatives:
        alternatives["validar_costos"] = (
            "Confirmá costos variables completos, comisiones y costos fijos en el mismo período. "
            "Medí capacidad antes de comprometer un volumen."
        )
    return outlook, alternatives


def review_decision(calculation, raw):
    outlook, alternatives = decision_profile(calculation)
    try:
        payload = json.loads(raw)
    except (TypeError, ValueError):
        payload = {}
    order = payload.get("priority") if isinstance(payload, dict) and payload.get("outlook")==outlook else None
    if not isinstance(order, list) or not 1 <= len(order) <= 2 or any(
        not isinstance(item, str) or item not in alternatives for item in order
    ) or len(order)!=len(set(order)):
        fallback = [key for key in ("reducir_fijo","ajustar_precio","validar_costos","validar_demanda") if key in alternatives]
        order = fallback[:2]
    return evidence_text(calculation)+"\n\n**Qué probar primero**\n\n"+ "\n".join(
        f"{position}. {alternatives[key]}" for position,key in enumerate(order,1)
    )
