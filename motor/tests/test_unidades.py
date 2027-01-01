from pathlib import Path

from fincadata_motor.catastro_cruce import planta_numero, rango_epoca
from fincadata_motor.clasificacion import decidir
from fincadata_motor.ingesta.xml_feeds import parsear
from fincadata_motor.normalizacion import entero, normalizar_telefono, sha256_telefono
from fincadata_motor.privacidad.robinson import huellas_de_csv

FIX = Path(__file__).parent / "fixtures"


def test_telefonos():
    assert normalizar_telefono("+34 612 34 56 78") == "+34612345678"
    assert normalizar_telefono("0034-612-345-678") == "+34612345678"
    assert normalizar_telefono("(93) 123 45 67") == "+34931234567"
    assert normalizar_telefono("34612345678") == "+34612345678"
    assert normalizar_telefono("+33 6 12 34 56 78") is None
    assert normalizar_telefono("12345") is None
    assert sha256_telefono("+34612345678") == sha256_telefono(normalizar_telefono("612 345 678"))


def test_numeros():
    assert entero("350.000 €") == 350000 and entero("1,450") == 1450 and entero("85,5") == 85


def test_clasificacion():
    assert decidir(True, 0, "").tipo == "agencia"
    assert decidir(False, 3, "vendo mi piso").tipo == "agencia"
    r = decidir(False, 1, "Piso luminoso. Honorarios no incluidos. Ref. BCN-2231")
    assert r.tipo == "agencia" and "honorarios" in r.motivo
    assert decidir(False, 1, "Vendo mi piso sin intermediarios, abstenerse agencias").tipo == "particular"
    assert decidir(False, 1, "Piso de 3 habitaciones con balcón").tipo == "desconocido"
    assert decidir(False, 1, "Colegiado AICAT 1234. Estudio financiero gratuito").tipo == "agencia"


def test_pistas_cruce():
    assert rango_epoca("Precioso piso en finca regia")[0] == (1850, 1936)
    assert rango_epoca("Obra nueva, entrega en 2027")[0] == (2020, 2030)
    assert rango_epoca("Edificio construido en 1972")[0] == (1970, 1974)
    assert planta_numero("4") == 4 and planta_numero("bajo") == 0 and planta_numero(None, "situado en la 5ª planta") == 5


def test_xml_kyero_tolerante():
    anuncios = parsear((FIX / "kyero.xml").read_bytes(), "auto", "xml:1", "Agencia Test")
    ids = [a.id_externo for a in anuncios]
    assert "K-101" in ids and "K-102" in ids
    a = next(x for x in anuncios if x.id_externo == "K-101")
    assert a.precio == 365000 and a.superficie_m2 == 92 and a.habitaciones == 3 and a.es_feed_agencia
    assert a.foto_principal_url.endswith("1.jpg") and a.lat == 41.3954
    b = next(x for x in anuncios if x.id_externo == "K-102")
    assert b.operacion == "alquiler" and b.precio == 1450


def test_xml_idealista():
    [a] = parsear((FIX / "idealista.xml").read_bytes(), "idealista", "xml:2", "Otra")
    assert a.id_externo == "ID-9" and a.precio == 299000 and a.codigo_postal == "08012"
    assert a.superficie_m2 == 71 and a.planta == "4" and a.precision_m == 30


def test_csv_robinson():
    csv = "id;telefono\n1;+34 612 345 678\n2;0034 699-111-222\n3;no es\n4;612345678\n"
    leidas, h = huellas_de_csv(csv)
    assert leidas == 4 and len(h) == 2
