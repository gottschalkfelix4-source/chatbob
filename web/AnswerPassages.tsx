import { useState } from "react";
import { ArrowUpRight, TextSearch } from "lucide-react";
import { t, type Obj } from "./api";
import { useHub } from "./state";
import { Action, Modal } from "./ui";
import SourceRead from "./SourceRead";
import { pageNumber } from "./sourceLocations";

export default function AnswerPassages({
  message,
  file,
}: {
  message: string;
  file: Obj;
}) {
  const h = useHub();
  const [open, show] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={
          t("Verwendete Ausschnitte", "Excerpts used") + " · " + file.name
        }
        onClick={() => show(true)}
      >
        <TextSearch />
        {t("Verwendete Ausschnitte", "Excerpts used")}
      </button>
      {open && (
        <Modal
          size="medium"
          title={t("Verwendete Ausschnitte", "Excerpts used")}
          close={() => show(false)}
        >
          <SourceRead path={"knowledge/answers/" + message + "/" + file.id}>
            {(data, verify) => (
              <div className="stack answerPassages">
                <div>
                  <strong>
                    {data.name} · v{data.rev}
                  </strong>
                  {data.historical && (
                    <small className="tag warn">
                      {t("Historisch · aktuell v", "Historical · current v")}
                      {data.current}
                    </small>
                  )}
                </div>
                <small>
                  {data.via === "collection"
                    ? t("Wissenssammlung", "Collection")
                    : data.via === "project"
                      ? t("Projektwissen", "Project knowledge")
                      : t("Anhang", "Attachment")}{" "}
                  ·{" "}
                  {t(
                    "Diese Stellen waren im Modellkontext enthalten. Eine Nennung belegt keine Aussage.",
                    "These passages were included in the model context. Inclusion does not establish a claim.",
                  )}
                </small>
                {data.items.map((item: Obj, i: number) => {
                  const page = pageNumber(item.anchor);
                  const where = page
                    ? t("Seite ", "Page ") + page
                    : item.anchor;
                  return (
                    <section key={i}>
                      <div className="row wrap">
                        <strong>{where}</strong>
                        {item.ocr && (
                          <small className="tag warn">
                            {t("OCR · Lesart prüfen", "OCR · check wording")}
                          </small>
                        )}
                      </div>
                      {item.section && <small>{item.section}</small>}
                      <blockquote>{item.text}</blockquote>
                      <Action
                        onRun={async () => {
                          const current = await verify();
                          const target = current?.items[i];
                          if (
                            !current ||
                            !target ||
                            target.anchor !== item.anchor
                          )
                            return;
                          show(false);
                          h.show({
                            id: current.id,
                            rev: current.rev,
                            name: current.name,
                            anchor: target.anchor,
                            source: true,
                          });
                        }}
                      >
                        {t("Fundstelle öffnen", "Open passage")}{" "}
                        <ArrowUpRight />
                      </Action>
                    </section>
                  );
                })}
              </div>
            )}
          </SourceRead>
        </Modal>
      )}
    </>
  );
}
