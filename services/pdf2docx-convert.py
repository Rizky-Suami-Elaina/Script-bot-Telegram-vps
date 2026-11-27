import sys
from pdf2docx import Converter
pdf_path, out_path = sys.argv[1], sys.argv[2]
cv = Converter(pdf_path)
cv.convert(out_path)
cv.close()
