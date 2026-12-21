from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from documentos_local import extract


class DocumentTests(unittest.TestCase):
    def test_ooxml_reads_cells_without_evaluating_formulas(self):
        with TemporaryDirectory() as directory:
            path=Path(directory)/"input"
            with ZipFile(path,"w") as archive:
                archive.writestr("xl/worksheets/sheet1.xml",
                    "<worksheet><row><c t='inlineStr'><is><t>Gastos</t></is></c><c><f>EXTERNAL()</f><v>22</v></c></row></worksheet>")
            result=extract(path,"budget.xlsx")["texto_no_confiable"]
            self.assertIn("Gastos\t22",result)
            self.assertNotIn("EXTERNAL",result)

    def test_word_rejects_dtd_and_macros(self):
        with TemporaryDirectory() as directory:
            path=Path(directory)/"input"
            with ZipFile(path,"w") as archive:
                archive.writestr("word/document.xml","<!DOCTYPE doc [<!ENTITY a 'x'>]><doc>&a;</doc>")
            with self.assertRaises(ValueError):
                extract(path,"notes.docx")
            with ZipFile(path,"w") as archive:
                archive.writestr("word/document.xml","<doc><p><t>Proyecto norte</t></p></doc>")
            self.assertEqual(extract(path,"notes.docx")["texto_no_confiable"],"Proyecto norte")
            with ZipFile(path,"a") as archive:
                archive.writestr("word/vbaProject.bin","macro")
            with self.assertRaises(ValueError):
                extract(path,"notes.docx")
