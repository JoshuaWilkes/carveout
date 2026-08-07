import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Font } from "opentype.js";
import PreviewStage from "./components/PreviewStage";
import SelectStage, { type Seed } from "./components/SelectStage";
import Sidebar, { type Updaters } from "./components/Sidebar";
import TemplateStage from "./components/TemplateStage";
import { migrateDoc, newDoc } from "./defaults";
import {
  CUSTOM_FONT_ID,
  clearCustomFont,
  customFontData,
  findSpec,
  getLoadedFont,
  installCustomFont,
  loadFont,
} from "./lib/fonts";
import { bbox, fitPolyToRect, makeShape, type Poly } from "./lib/geometry";
import { loadImageData, normaliseUpload, type LoadedImage } from "./lib/image";
import {
  arrayBufferToBase64,
  base64ToArrayBuffer,
  deleteProject,
  downloadText,
  lastOpenedId,
  listProjects,
  loadProject,
  newId,
  parseProjectFile,
  rememberOpened,
  saveProject,
  slugify,
  toProjectFile,
} from "./lib/storage";
import { buildTemplate } from "./lib/template";
import { computeTextBox } from "./lib/textArea";
import { layoutText, layoutToPath } from "./lib/textLayout";
import type { Doc, ProjectMeta } from "./types";

type Tab = "select" | "design" | "template";

export default function App() {
  const [doc, setDoc] = useState<Doc>(() => newDoc());
  const [projectId, setProjectId] = useState<string>(() => newId());
  const [tab, setTab] = useState<Tab>("design");
  const [image, setImage] = useState<LoadedImage | null>(null);
  const [font, setFont] = useState<Font | null>(null);
  const [seeds, setSeeds] = useState<Seed[]>([]);
  const [detectToken, setDetectToken] = useState(0);
  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">(
    "idle",
  );
  const [error, setError] = useState<string | null>(null);
  const [animate, setAnimate] = useState(false);
  const [animateSpeed, setAnimateSpeed] = useState(0.7);
  const [booted, setBooted] = useState(false);
  const previewCanvas = useRef<HTMLCanvasElement | null>(null);

  /* --- updaters ------------------------------------------------------------ */
  const update: Updaters = useMemo(
    () => ({
      set: (p) => setDoc((d) => ({ ...d, ...p })),
      typography: (p) =>
        setDoc((d) => ({ ...d, typography: { ...d.typography, ...p } })),
      selection: (p) =>
        setDoc((d) => ({ ...d, selection: { ...d.selection, ...p } })),
      dims: (p) => setDoc((d) => ({ ...d, dims: { ...d.dims, ...p } })),
      outline: (p) =>
        setDoc((d) => ({ ...d, outline: { ...d.outline, ...p } })),
      textBox: (p) =>
        setDoc((d) => ({ ...d, textBox: { ...d.textBox, ...p } })),
      carve: (p) => setDoc((d) => ({ ...d, carve: { ...d.carve, ...p } })),
      light: (p) => setDoc((d) => ({ ...d, light: { ...d.light, ...p } })),
      appearance: (p) =>
        setDoc((d) => ({ ...d, appearance: { ...d.appearance, ...p } })),
      wood: (p) =>
        setDoc((d) => ({
          ...d,
          appearance: { ...d.appearance, wood: { ...d.appearance.wood, ...p } },
        })),
      template: (p) =>
        setDoc((d) => ({ ...d, template: { ...d.template, ...p } })),
      print: (p) => setDoc((d) => ({ ...d, print: { ...d.print, ...p } })),
    }),
    [],
  );

  /* --- restore the last project ------------------------------------------- */
  useEffect(() => {
    (async () => {
      try {
        const list = await listProjects();
        setProjects(list);
        const last = lastOpenedId();
        if (last) {
          const saved = await loadProject(last);
          if (saved) {
            setDoc(migrateDoc(saved.doc));
            setProjectId(saved.id);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBooted(true);
      }
    })();
  }, []);

  /* --- image ---------------------------------------------------------------- */
  useEffect(() => {
    let cancelled = false;
    if (!doc.image) {
      setImage(null);
      return;
    }
    loadImageData(doc.image.dataUrl)
      .then((loaded) => {
        if (!cancelled) setImage(loaded);
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : String(err)),
      );
    return () => {
      cancelled = true;
    };
  }, [doc.image]);

  /* --- font ----------------------------------------------------------------- */
  useEffect(() => {
    let cancelled = false;
    if (doc.fontId === CUSTOM_FONT_ID) {
      const loaded = getLoadedFont(CUSTOM_FONT_ID);
      if (loaded) {
        setFont(loaded);
        return;
      }
      // The embedded font travels with the document; reinstall it after a reload.
      if (doc.customFont) {
        try {
          installCustomFont(
            doc.customFont.name,
            base64ToArrayBuffer(doc.customFont.data),
          );
          setFont(getLoadedFont(CUSTOM_FONT_ID) ?? null);
          return;
        } catch {
          setError(
            "The embedded font could not be read; falling back to Cinzel.",
          );
        }
      }
      update.set({ fontId: "cinzel" });
      return;
    }
    loadFont(doc.fontId)
      .then((f) => {
        if (!cancelled) setFont(f);
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : String(err)),
      );
    return () => {
      cancelled = true;
    };
  }, [doc.fontId, doc.customFont, update]);

  /* --- derived geometry ------------------------------------------------------ */
  const hasTrace =
    doc.outline.source === "photo" && doc.outline.tracedPoly.length > 2;

  const tracedAspect = useMemo(() => {
    if (!hasTrace) return null;
    const b = bbox(doc.outline.tracedPoly);
    return b.h > 0 ? b.w / b.h : null;
  }, [hasTrace, doc.outline.tracedPoly]);

  const boardPoly: Poly = useMemo(() => {
    const { widthMm, heightMm } = doc.dims;
    if (hasTrace) {
      return fitPolyToRect(doc.outline.tracedPoly, {
        x: 0,
        y: 0,
        w: widthMm,
        h: heightMm,
      });
    }
    return makeShape(
      doc.outline.shape,
      widthMm,
      heightMm,
      doc.outline.cornerRadiusMm,
    );
  }, [hasTrace, doc.outline, doc.dims]);

  const textBoxResult = useMemo(
    () =>
      computeTextBox({
        poly: boardPoly,
        mode: doc.textBox.mode,
        marginMm: doc.textBox.marginMm,
        manual: doc.textBox.manual ?? undefined,
      }),
    [boardPoly, doc.textBox],
  );
  const textBox = textBoxResult.rect;

  const layout = useMemo(
    () => (font ? layoutText(font, textBox, doc.typography) : null),
    [font, textBox, doc.typography],
  );

  const glyphPath = useMemo(
    () => (font && layout ? layoutToPath(font, layout) : ""),
    [font, layout],
  );

  const fontName = findSpec(doc.fontId)?.name ?? doc.fontId;

  const built = useMemo(
    () =>
      buildTemplate({
        boardPoly,
        widthMm: doc.dims.widthMm,
        heightMm: doc.dims.heightMm,
        layout,
        glyphPath,
        textBox,
        unit: doc.unit,
        settings: doc.template,
        title: doc.name,
        fontName,
      }),
    [
      boardPoly,
      doc.dims,
      layout,
      glyphPath,
      textBox,
      doc.unit,
      doc.template,
      doc.name,
      fontName,
    ],
  );

  /* --- dimensions with the aspect lock --------------------------------------- */
  const setWidth = useCallback(
    (mm: number) => {
      setDoc((d) => {
        if (d.dims.lockAspect && tracedAspect) {
          return {
            ...d,
            dims: { ...d.dims, widthMm: mm, heightMm: mm / tracedAspect },
          };
        }
        return { ...d, dims: { ...d.dims, widthMm: mm } };
      });
    },
    [tracedAspect],
  );

  const setHeight = useCallback(
    (mm: number) => {
      setDoc((d) => {
        if (d.dims.lockAspect && tracedAspect) {
          return {
            ...d,
            dims: { ...d.dims, heightMm: mm, widthMm: mm * tracedAspect },
          };
        }
        return { ...d, dims: { ...d.dims, heightMm: mm } };
      });
    },
    [tracedAspect],
  );

  /* --- selection ------------------------------------------------------------- */
  const handleOutline = useCallback((poly: Poly) => {
    setDoc((d) => {
      if (poly.length < 3) {
        return { ...d, outline: { ...d.outline, tracedPoly: [] } };
      }
      const b = bbox(poly);
      const aspect = b.h > 0 ? b.w / b.h : 1;
      const dims = d.dims.lockAspect
        ? { ...d.dims, heightMm: d.dims.widthMm / aspect }
        : d.dims;
      return {
        ...d,
        outline: { ...d.outline, source: "photo", tracedPoly: poly },
        dims,
      };
    });
  }, []);

  const handleUpload = async (file: File) => {
    try {
      const { dataUrl, width, height } = await normaliseUpload(file);
      setSeeds([]);
      setDoc((d) => ({
        ...d,
        image: { dataUrl, width, height, name: file.name },
        outline: { ...d.outline, source: "photo", tracedPoly: [] },
      }));
      setTab("select");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleClearImage = () => {
    setSeeds([]);
    setDoc((d) => ({
      ...d,
      image: null,
      outline: { ...d.outline, source: "shape", tracedPoly: [] },
    }));
  };

  const handleCustomFont = async (file: File) => {
    try {
      const buffer = await file.arrayBuffer();
      installCustomFont(file.name, buffer);
      setDoc((d) => ({
        ...d,
        fontId: CUSTOM_FONT_ID,
        customFont: {
          name: file.name.replace(/\.[^.]+$/, ""),
          data: arrayBufferToBase64(buffer),
        },
      }));
    } catch {
      setError(
        "That font file could not be read. TTF, OTF and WOFF are supported (not WOFF2).",
      );
    }
  };

  /* --- persistence ------------------------------------------------------------ */
  const makeThumbnail = useCallback((): string | undefined => {
    const src = previewCanvas.current;
    if (!src || !src.width) return undefined;
    const w = 200;
    const h = Math.max(1, Math.round((src.height / src.width) * w));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return undefined;
    ctx.drawImage(src, 0, 0, w, h);
    try {
      return c.toDataURL("image/jpeg", 0.7);
    } catch {
      return undefined;
    }
  }, []);

  useEffect(() => {
    if (!booted) return;
    setSaveState("saving");
    const id = window.setTimeout(async () => {
      try {
        const now = Date.now();
        const existing = projects.find((p) => p.id === projectId);
        await saveProject({
          id: projectId,
          name: doc.name,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
          thumbnail: makeThumbnail() ?? existing?.thumbnail,
          doc,
        });
        setProjects(await listProjects());
        setSaveState("saved");
      } catch (err) {
        setSaveState("idle");
        setError(err instanceof Error ? err.message : String(err));
      }
    }, 900);
    return () => window.clearTimeout(id);
    // `projects` is read only to preserve createdAt; including it would loop on save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, projectId, booted, makeThumbnail]);

  const handleOpenProject = async (id: string) => {
    try {
      const saved = await loadProject(id);
      if (!saved) return;
      clearCustomFont();
      setSeeds([]);
      setDoc(migrateDoc(saved.doc));
      setProjectId(saved.id);
      rememberOpened(saved.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteProject = async (id: string) => {
    await deleteProject(id);
    setProjects(await listProjects());
    if (id === projectId) handleNewProject();
  };

  const handleNewProject = () => {
    clearCustomFont();
    setSeeds([]);
    setDoc(newDoc());
    setProjectId(newId());
  };

  const handleExportProject = () => {
    const custom = customFontData();
    const payload: Doc =
      doc.fontId === CUSTOM_FONT_ID && custom
        ? {
            ...doc,
            customFont: {
              name: custom.name,
              data: arrayBufferToBase64(custom.data),
            },
          }
        : doc;
    downloadText(
      `${slugify(doc.name)}.carveout.json`,
      JSON.stringify(toProjectFile(doc.name, payload), null, 2),
      "application/json",
    );
  };

  const handleImportProject = async (file: File) => {
    try {
      const parsed = parseProjectFile(await file.text());
      clearCustomFont();
      setSeeds([]);
      setDoc(migrateDoc(parsed.doc));
      setProjectId(newId());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  /* --- drag and drop a photo anywhere ----------------------------------------- */
  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault();
    const drop = (e: DragEvent) => {
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      if (file.type.startsWith("image/")) void handleUpload(file);
      else if (file.name.endsWith(".json")) void handleImportProject(file);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="app">
      <Sidebar
        doc={doc}
        update={update}
        layout={layout}
        hasImage={!!doc.image}
        hasTrace={hasTrace}
        animate={animate}
        animateSpeed={animateSpeed}
        onAnimate={setAnimate}
        onAnimateSpeed={setAnimateSpeed}
        onUpload={handleUpload}
        onClearImage={handleClearImage}
        onDetect={() => {
          setTab("select");
          setSeeds([]);
          setDetectToken((t) => t + 1);
        }}
        onResetSelection={() => {
          setSeeds([]);
          handleOutline([]);
        }}
        onCustomFont={handleCustomFont}
        onWidth={setWidth}
        onHeight={setHeight}
        projects={projects}
        currentId={projectId}
        onOpenProject={handleOpenProject}
        onDeleteProject={handleDeleteProject}
        onNewProject={handleNewProject}
        onExportProject={handleExportProject}
        onImportProject={handleImportProject}
        saveState={saveState}
        onError={setError}
      />

      <main className="stage">
        <nav className="tabs">
          <button
            className={tab === "select" ? "tab active" : "tab"}
            onClick={() => setTab("select")}
          >
            Trace outline
          </button>
          <button
            className={tab === "design" ? "tab active" : "tab"}
            onClick={() => setTab("design")}
          >
            Carving preview
          </button>
          <button
            className={tab === "template" ? "tab active" : "tab"}
            onClick={() => setTab("template")}
          >
            Measured template
          </button>
          <div className="tab-spacer" />
          {layout?.overflow && (
            <span className="tab-warn">{layout.overflowReason}</span>
          )}
          {textBoxResult.degraded && (
            <span className="tab-warn">
              No room for text at that margin — using the bounding box instead
            </span>
          )}
        </nav>

        <div className="stage-body">
          {tab === "select" && (
            <SelectStage
              image={image}
              settings={doc.selection}
              seeds={seeds}
              onSeedsChange={setSeeds}
              onOutline={handleOutline}
              autoDetectToken={detectToken}
              savedPoly={doc.outline.tracedPoly}
            />
          )}
          {tab === "design" && (
            <PreviewStage
              boardPoly={boardPoly}
              widthMm={doc.dims.widthMm}
              heightMm={doc.dims.heightMm}
              layout={layout}
              font={font}
              textBox={textBox}
              carve={doc.carve}
              light={doc.light}
              onLightChange={(l) => update.light(l)}
              animate={animate}
              animateSpeed={animateSpeed}
              image={image}
              usePhoto={doc.appearance.usePhoto}
              tracedPoly={hasTrace ? doc.outline.tracedPoly : []}
              woodColour={doc.appearance.woodColour}
              letterColour={doc.appearance.letterColour}
              letterOpacity={doc.appearance.letterOpacity}
              wood={doc.appearance.wood}
              showTextBox={doc.template.showTextBox}
              onCanvasReady={(c) => {
                previewCanvas.current = c;
              }}
            />
          )}
          {tab === "template" && (
            <TemplateStage
              built={built}
              layout={layout}
              textBox={textBox}
              unit={doc.unit}
              fractional={doc.template.fractional}
              denom={doc.template.denom}
              print={doc.print}
              projectName={doc.name}
            />
          )}
        </div>
      </main>

      {error && (
        <div className="toast" role="alert">
          <span>{error}</span>
          <button onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}
    </div>
  );
}
