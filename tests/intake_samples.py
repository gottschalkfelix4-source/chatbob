"""All inputs are generated locally. No credentials, macros or user documents."""

from io import BytesIO
from zipfile import ZIP_DEFLATED, ZipFile


def odf(kind="text", manifest=None, body=None, hazard=""):
    mime = "application/vnd.oasis.opendocument." + kind
    office = "urn:oasis:names:tc:opendocument:xmlns:office:1.0"
    text = "urn:oasis:names:tc:opendocument:xmlns:text:1.0"
    mf = "urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"
    element = body or kind
    stream = BytesIO()
    with ZipFile(stream, "w") as archive:
        archive.writestr("mimetype", mime)
        archive.writestr(
            "content.xml",
            f"""
        <office:document-content xmlns:office="{office}" xmlns:text="{text}" office:version="1.3">
           <office:body><office:{element}><text:p>Prüfnummer Nord 1749</text:p>{hazard}</office:{element}></office:body>
        </office:document-content>""".strip(),
            compress_type=ZIP_DEFLATED,
        )
        archive.writestr(
            "META-INF/manifest.xml",
            f"""
        <manifest:manifest xmlns:manifest="{mf}" manifest:version="1.3">
          <manifest:file-entry manifest:full-path="/" manifest:media-type="{manifest or mime}"/>
          <manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
        </manifest:manifest>""".strip(),
            compress_type=ZIP_DEFLATED,
        )
    return stream.getvalue()
