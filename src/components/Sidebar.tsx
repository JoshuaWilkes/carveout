import { useRef } from "react";
import type {
  CarveParams,
  LightParams,
  WoodOptions,
} from "../lib/carveSurface";
import { METHOD_LABEL, type CarveMethod } from "../lib/carving/technique";
import { timberGroups, type Timber } from "../lib/carving/timber";
import type { BoardShape } from "../lib/geometry";
import { PAGE_SIZES, type PageSizeId, type PrintSettings } from "../lib/print";
import type { TemplateSettings } from "../lib/template";
import type { Layout, TypographyOptions } from "../lib/textLayout";
import {
  uniformMargins,
  type Margins,
  type TextBoxFit,
  type TextBoxMode,
} from "../lib/textArea";
import { formatLength, type Unit } from "../lib/units";
import type {
  Appearance,
  CarvingSettings,
  Dimensions,
  Doc,
  OutlineState,
  ProjectMeta,
  RegionMode,
  SelectionSettings,
  SelectionTool,
  TextBoxSettings,
} from "../types";
import FontPicker from "./FontPicker";
import {
  Button,
  ColourInput,
  Field,
  LengthInput,
  LightPad,
  Row,
  Section,
  Segmented,
  Slider,
  Toggle,
} from "./ui";

export interface Updaters {
  set: (partial: Partial<Doc>) => void;
  typography: (p: Partial<TypographyOptions>) => void;
  selection: (p: Partial<SelectionSettings>) => void;
  dims: (p: Partial<Dimensions>) => void;
  outline: (p: Partial<OutlineState>) => void;
  textBox: (p: Partial<TextBoxSettings>) => void;
  carve: (p: Partial<CarveParams>) => void;
  carving: (p: Partial<CarvingSettings>) => void;
  light: (p: Partial<LightParams>) => void;
  appearance: (p: Partial<Appearance>) => void;
  wood: (p: Partial<WoodOptions>) => void;
  template: (p: Partial<TemplateSettings>) => void;
  print: (p: Partial<PrintSettings>) => void;
}

interface Props {
  doc: Doc;
  /** The size in force — derived from a reference measurement when there is one. */
  dims: Dimensions;
  measuring: boolean;
  onMeasure: () => void;
  onCancelMeasure: () => void;
  onClearScaleRef: () => void;
  update: Updaters;
  layout: Layout | null;
  hasImage: boolean;
  hasTrace: boolean;
  animate: boolean;
  animateSpeed: number;
  onAnimate: (v: boolean) => void;
  onAnimateSpeed: (v: number) => void;
  onUpload: (file: File) => void;
  onClearImage: () => void;
  onDetect: () => void;
  onResetSelection: () => void;
  onClearRegion: () => void;
  onResetAll: () => void;
  onTextBoxMode: (mode: TextBoxMode) => void;
  onResetTextBox: () => void;
  onCustomFont: (file: File) => void;
  onWidth: (mm: number) => void;
  onHeight: (mm: number) => void;
  projects: ProjectMeta[];
  currentId: string;
  onOpenProject: (id: string) => void;
  onDeleteProject: (id: string) => void;
  onNewProject: () => void;
  onExportProject: () => void;
  onImportProject: (file: File) => void;
  saveState: "idle" | "saving" | "saved";
  onError: (m: string) => void;
}

const PLACEMENT_HINT: Record<TextBoxMode, string> = {
  auto: "Fitted inside the outline automatically, once the margins are held back",
  manual: "Drag the box on the Carving preview; it snaps to the centre, to equal margins and to round numbers",
  bbox: "Ignores the shape and uses the full bounding box, inset by the margins",
};

const FIT_HINT: Record<TextBoxFit, string> = {
  widest:
    "The widest box that stays a sensible height — takes the full span of the piece where it can",
  tallest: "The tallest box that stays a sensible width",
  area: "The most room overall, which on a live-edged piece is often not the widest",
};

const MARGIN_SIDES: Array<{ key: keyof Margins; label: string }> = [
  { key: "top", label: "Top" },
  { key: "right", label: "Right" },
  { key: "bottom", label: "Bottom" },
  { key: "left", label: "Left" },
];

const TOOL_HINT: Record<SelectionTool, string> = {
  wand: "Click the workpiece and the outline follows the colour",
  rect: "Drag a box on the photo — good enough when the piece is square-edged",
  lasso: "Draw roughly around the piece; the edge is found inside what you drew",
};

const SHAPES: Array<{ value: BoardShape; label: string }> = [
  { value: "rect", label: "Rectangle" },
  { value: "rounded", label: "Rounded" },
  { value: "ellipse", label: "Oval" },
  { value: "plaque", label: "Plaque" },
  { value: "shield", label: "Shield" },
];

/** One line on what the chosen timber is like to carve letters in. */
const TIMBER_HINT = (t: Timber | undefined): string | undefined =>
  t && `${t.note}${t.caution ? ` ${t.caution}` : ""}`;

export default function Sidebar(props: Props) {
  const { doc, dims, update, layout } = props;
  const currentTimber = timberGroups()
    .flatMap((g) => g.timbers)
    .find((t) => t.id === doc.carving.timberId);
  const unit = doc.unit;
  /** A reference line is down and the width and height are being derived from it. */
  const calibrated = !!doc.scaleRef && props.hasTrace;
  const fileRef = useRef<HTMLInputElement>(null);
  const fontFileRef = useRef<HTMLInputElement>(null);
  const projectFileRef = useRef<HTMLInputElement>(null);

  const fmt = (mm: number) =>
    formatLength(mm, unit, {
      fractional: doc.template.fractional,
      denom: doc.template.denom,
    });

  const hasRegion = (doc.selection.region?.length ?? 0) > 2;
  const verbatim = hasRegion && doc.selection.regionMode === "outline";

  return (
    <aside className="sidebar">
      <header className="brand">
        <div className="brand-mark" aria-hidden>
          ⌬
        </div>
        <div>
          <h1>CarveOut</h1>
          <p>Lettering templates for hand carving</p>
        </div>
        <button
          className="brand-reset"
          title="Put every setting back to its default and start a blank piece"
          onClick={props.onResetAll}
        >
          Reset
        </button>
      </header>

      <div className="sidebar-scroll">
        {/* ---------------------------------------------------------------- */}
        <Section title="Workpiece" step={1}>
          <Field>
            <Segmented
              value={doc.outline.source}
              onChange={(v) => update.outline({ source: v })}
              options={[
                { value: "shape", label: "Stock shape" },
                { value: "photo", label: "From a photo" },
              ]}
            />
          </Field>

          {doc.outline.source === "shape" ? (
            <>
              <Field label="Profile">
                <div className="shape-grid">
                  {SHAPES.map((s) => (
                    <button
                      key={s.value}
                      className={`shape-chip${doc.outline.shape === s.value ? " active" : ""}`}
                      onClick={() => update.outline({ shape: s.value })}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </Field>
              {doc.outline.shape === "rounded" && (
                <Field label="Corner radius">
                  <LengthInput
                    mm={doc.outline.cornerRadiusMm}
                    unit={unit}
                    onChange={(mm) => update.outline({ cornerRadiusMm: mm })}
                    min={0}
                    max={Math.min(dims.widthMm, dims.heightMm) / 2}
                  />
                </Field>
              )}
            </>
          ) : (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) props.onUpload(f);
                  e.target.value = "";
                }}
              />
              <Row>
                <Button
                  onClick={() => fileRef.current?.click()}
                  variant="primary"
                  full
                >
                  {props.hasImage ? "Replace photo" : "Upload photo"}
                </Button>
                {props.hasImage && (
                  <Button onClick={props.onClearImage}>Remove</Button>
                )}
              </Row>

              {props.hasImage && (
                <>
                  <Field
                    label="Selection tool"
                    hint={TOOL_HINT[doc.selection.tool]}
                  >
                    <Segmented
                      value={doc.selection.tool}
                      onChange={(v: SelectionTool) =>
                        update.selection({ tool: v })
                      }
                      options={[
                        { value: "wand", label: "Magic wand" },
                        { value: "rect", label: "Rectangle" },
                        { value: "lasso", label: "Freehand" },
                      ]}
                    />
                  </Field>

                  {hasRegion && (
                    <>
                      <Field
                        label="The shape I drew"
                        hint={
                          doc.selection.regionMode === "refine"
                            ? "The detector only looks inside your shape, and snaps to the real edge it finds there"
                            : "The outline is exactly what you drew"
                        }
                      >
                        <Segmented
                          value={doc.selection.regionMode}
                          onChange={(v: RegionMode) =>
                            update.selection({ regionMode: v })
                          }
                          options={[
                            { value: "refine", label: "Snap to the edge" },
                            { value: "outline", label: "Use as drawn" },
                          ]}
                        />
                      </Field>
                      <Button onClick={props.onClearRegion} full>
                        Clear the drawn shape
                      </Button>
                    </>
                  )}

                  <Row>
                    <Button onClick={props.onDetect} full>
                      Detect workpiece
                    </Button>
                    <Button onClick={props.onResetSelection}>Clear</Button>
                  </Row>

                  {/* None of the colour analysis applies when the drawn shape is
                      taken verbatim, so it is hidden rather than left there doing
                      nothing when the sliders are dragged. */}
                  {!verbatim && (
                    <>
                      <Field
                        label="Tolerance"
                        hint="How different a pixel may be and still be included"
                      >
                        <Slider
                          value={doc.selection.tolerance}
                          min={1}
                          max={80}
                          onChange={(v) => update.selection({ tolerance: v })}
                          format={(v) => `${v}%`}
                        />
                      </Field>
                      <Field label="Grow / shrink edge">
                        <Slider
                          value={doc.selection.feather}
                          min={-12}
                          max={12}
                          onChange={(v) => update.selection({ feather: v })}
                          format={(v) => `${v > 0 ? "+" : ""}${v} px`}
                        />
                      </Field>
                    </>
                  )}
                  <Field label="Outline smoothing">
                    <Slider
                      value={doc.selection.simplifyPx}
                      min={0}
                      max={8}
                      step={0.2}
                      onChange={(v) => update.selection({ simplifyPx: v })}
                      format={(v) => v.toFixed(1)}
                    />
                  </Field>
                  {!verbatim && (
                    <>
                      <Toggle
                        checked={doc.selection.contiguous}
                        onChange={(v) => update.selection({ contiguous: v })}
                        label="Connected region only"
                      />
                      <Toggle
                        checked={doc.selection.invert}
                        onChange={(v) => update.selection({ invert: v })}
                        label="Invert (click the background instead)"
                      />
                      <Toggle
                        checked={doc.selection.fillHoles}
                        onChange={(v) => update.selection({ fillHoles: v })}
                        label="Fill holes from knots and grain"
                      />
                      <Toggle
                        checked={doc.selection.largestOnly}
                        onChange={(v) => update.selection({ largestOnly: v })}
                        label="Discard stray specks"
                      />
                    </>
                  )}
                </>
              )}
              {!props.hasTrace && props.hasImage && (
                <p className="hint warn">
                  Click the workpiece on the image to trace it. Until then the
                  stock shape is used.
                </p>
              )}
            </>
          )}
        </Section>

        {/* ---------------------------------------------------------------- */}
        <Section title="Dimensions" step={2}>
          <Field label="Working units">
            <Segmented
              value={unit}
              onChange={(v: Unit) => update.set({ unit: v })}
              options={[
                { value: "mm", label: "mm" },
                { value: "cm", label: "cm" },
                { value: "in", label: "inches" },
              ]}
            />
          </Field>
          {/* Sizing from a reference is only meaningful once there is a photo with an
              outline on it — there is nothing to measure against otherwise. */}
          {props.hasImage && props.hasTrace && (
            <Field
              label="Size from the photo"
              hint={
                calibrated
                  ? "Both dimensions come from this measurement, so the traced proportions are held exactly"
                  : "Mark something on the photo you have measured — a board edge, or the ruler in shot — and the rest follows"
              }
            >
              {props.measuring ? (
                <>
                  <p className="hint warn">
                    Drag along your measured feature on the Trace outline tab. The
                    ends snap to the outline.
                  </p>
                  <Button onClick={props.onCancelMeasure} full>
                    Cancel
                  </Button>
                </>
              ) : (
                <Row>
                  <Button
                    onClick={props.onMeasure}
                    variant={calibrated ? "default" : "primary"}
                    full
                  >
                    {calibrated
                      ? "Redraw the reference"
                      : "Measure from the photo…"}
                  </Button>
                  {calibrated && (
                    <Button onClick={props.onClearScaleRef}>Remove</Button>
                  )}
                </Row>
              )}
            </Field>
          )}

          {calibrated && (
            <Field
              label="That line measures"
              hint="Type what you measured with a tape or rule"
            >
              <LengthInput
                mm={doc.scaleRef!.lengthMm}
                unit={unit}
                onChange={(mm) =>
                  update.set({
                    scaleRef: { ...doc.scaleRef!, lengthMm: Math.max(1, mm) },
                  })
                }
                min={1}
              />
            </Field>
          )}

          <Row>
            <Field label="Width">
              <LengthInput
                mm={dims.widthMm}
                unit={unit}
                onChange={props.onWidth}
                min={5}
                disabled={calibrated}
              />
            </Field>
            <Field label="Height">
              <LengthInput
                mm={dims.heightMm}
                unit={unit}
                onChange={props.onHeight}
                min={5}
                disabled={calibrated || (dims.lockAspect && props.hasTrace)}
              />
            </Field>
          </Row>
          {!calibrated && (
            <Toggle
              checked={dims.lockAspect}
              onChange={(v) => update.dims({ lockAspect: v })}
              label={
                props.hasTrace
                  ? "Hold the traced shape’s proportions"
                  : "Hold proportions (needs a traced outline)"
              }
            />
          )}
          <Field
            label="Stock thickness"
            hint="Recorded on the template; also caps the cut depth"
          >
            <LengthInput
              mm={dims.thicknessMm}
              unit={unit}
              onChange={(mm) => update.dims({ thicknessMm: mm })}
              min={1}
            />
          </Field>
          {unit === "in" && (
            <Field label="Round fractions to">
              <Segmented
                value={String(doc.template.denom)}
                onChange={(v) => update.template({ denom: Number(v) })}
                options={[
                  { value: "8", label: "⅛" },
                  { value: "16", label: "¹⁄₁₆" },
                  { value: "32", label: "¹⁄₃₂" },
                  { value: "64", label: "¹⁄₆₄" },
                ]}
              />
            </Field>
          )}
        </Section>

        {/* ---------------------------------------------------------------- */}
        <Section title="Lettering" step={3}>
          <Field>
            <textarea
              className="text-input"
              rows={4}
              value={doc.typography.text}
              spellCheck={false}
              onChange={(e) => update.typography({ text: e.target.value })}
              placeholder="Type your text — Enter starts a new line"
            />
          </Field>

          <Field label="Style">
            <FontPicker
              value={doc.fontId}
              onChange={(id) => update.set({ fontId: id })}
              sampleText={doc.typography.text}
              onError={props.onError}
            />
          </Field>

          <input
            ref={fontFileRef}
            type="file"
            accept=".ttf,.otf,.woff,font/ttf,font/otf"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) props.onCustomFont(f);
              e.target.value = "";
            }}
          />
          <Button
            onClick={() => fontFileRef.current?.click()}
            variant="ghost"
            full
          >
            Use my own font file…
          </Button>

          <Field label="Letter case">
            <Segmented
              value={doc.typography.transform}
              onChange={(v) => update.typography({ transform: v })}
              options={[
                { value: "none", label: "As typed" },
                { value: "upper", label: "UPPER" },
                { value: "title", label: "Title" },
                { value: "lower", label: "lower" },
              ]}
            />
          </Field>

          <Field label="Alignment">
            <Segmented
              value={doc.typography.align}
              onChange={(v) => update.typography({ align: v })}
              options={[
                { value: "left", label: "⯇", title: "Left" },
                { value: "center", label: "≡", title: "Centred" },
                { value: "right", label: "⯈", title: "Right" },
                { value: "justify", label: "☰", title: "Justified" },
              ]}
            />
          </Field>
          <Field label="Vertical">
            <Segmented
              value={doc.typography.vAlign}
              onChange={(v) => update.typography({ vAlign: v })}
              options={[
                { value: "top", label: "Top" },
                { value: "middle", label: "Middle" },
                { value: "bottom", label: "Bottom" },
              ]}
            />
          </Field>

          {doc.typography.align === "justify" && (
            <>
              <Toggle
                checked={doc.typography.justifyLastLine}
                onChange={(v) => update.typography({ justifyLastLine: v })}
                label="Justify the last line too"
              />
              <Toggle
                checked={doc.typography.stretchSingleWords}
                onChange={(v) => update.typography({ stretchSingleWords: v })}
                label="Spread single words across the full width"
              />
            </>
          )}

          <Field label="Letter size">
            <Segmented
              value={doc.typography.sizeMode}
              onChange={(v) => update.typography({ sizeMode: v })}
              options={[
                { value: "fit", label: "Fit to area" },
                { value: "capHeight", label: "Set cap height" },
              ]}
            />
          </Field>
          {doc.typography.sizeMode === "capHeight" && (
            <Field label="Capital height">
              <LengthInput
                mm={doc.typography.capHeightMm}
                unit={unit}
                onChange={(mm) => update.typography({ capHeightMm: mm })}
                min={1}
              />
            </Field>
          )}

          <Field label="Line spacing">
            <Slider
              value={doc.typography.lineHeight}
              min={0.7}
              max={2.4}
              step={0.01}
              onChange={(v) => update.typography({ lineHeight: v })}
              format={(v) => `${v.toFixed(2)}×`}
            />
          </Field>
          <Field label="Letter spacing">
            <Slider
              value={doc.typography.letterSpacing}
              min={-0.05}
              max={0.4}
              step={0.005}
              onChange={(v) => update.typography({ letterSpacing: v })}
              format={(v) => `${(v * 1000).toFixed(0)}/1000 em`}
            />
          </Field>
          <Field label="Word spacing">
            <Slider
              value={doc.typography.wordSpacing}
              min={0.4}
              max={3}
              step={0.05}
              onChange={(v) => update.typography({ wordSpacing: v })}
              format={(v) => `${v.toFixed(2)}×`}
            />
          </Field>

          {layout && (
            <div className={`readout${layout.overflow ? " bad" : ""}`}>
              {layout.overflow ? (
                <strong>{layout.overflowReason}</strong>
              ) : (
                <>
                  <span>
                    Capital height <strong>{fmt(layout.capHeightMm)}</strong>
                  </span>
                  <span>
                    Line to line <strong>{fmt(layout.lineStepMm)}</strong>
                  </span>
                  <span>
                    Block <strong>{fmt(layout.blockWidth)}</strong> ×{" "}
                    <strong>{fmt(layout.blockHeight)}</strong>
                  </span>
                </>
              )}
            </div>
          )}
        </Section>

        {/* ---------------------------------------------------------------- */}
        <Section title="Text area" step={4} defaultOpen={false}>
          <Field label="Placement" hint={PLACEMENT_HINT[doc.textBox.mode]}>
            <Segmented
              value={doc.textBox.mode}
              onChange={props.onTextBoxMode}
              options={[
                { value: "auto", label: "Auto" },
                { value: "manual", label: "Place by hand" },
                { value: "bbox", label: "Full width" },
              ]}
            />
          </Field>

          {doc.textBox.mode === "auto" && (
            <Field
              label="Fit rule"
              hint={FIT_HINT[doc.textBox.fit]}
            >
              <Segmented
                value={doc.textBox.fit}
                onChange={(v: TextBoxFit) => update.textBox({ fit: v })}
                options={[
                  { value: "widest", label: "Widest" },
                  { value: "tallest", label: "Tallest" },
                  { value: "area", label: "Largest" },
                ]}
              />
            </Field>
          )}

          {doc.textBox.mode === "manual" && (
            <>
              <Toggle
                checked={doc.textBox.constrainToPiece}
                onChange={(v) => update.textBox({ constrainToPiece: v })}
                label="Keep the box inside the workpiece"
              />
              <Button onClick={props.onResetTextBox} full>
                Snap back to the automatic box
              </Button>
            </>
          )}

          <Field
            label={doc.textBox.linkedMargins ? "Margin from the edge" : "Margins"}
            hint={
              doc.textBox.mode === "manual"
                ? "Held back from the outline; the box snaps to these while you drag it"
                : "Clear space held back from the outline before the box is fitted"
            }
          >
            {doc.textBox.linkedMargins ? (
              <LengthInput
                mm={doc.textBox.margins.top}
                unit={unit}
                onChange={(mm) => update.textBox({ margins: uniformMargins(mm) })}
                min={0}
              />
            ) : (
              <div className="margin-grid">
                {MARGIN_SIDES.map((side) => (
                  <label key={side.key} className="margin-cell">
                    <span>{side.label}</span>
                    <LengthInput
                      mm={doc.textBox.margins[side.key]}
                      unit={unit}
                      onChange={(mm) =>
                        update.textBox({
                          margins: { ...doc.textBox.margins, [side.key]: mm },
                        })
                      }
                      min={0}
                    />
                  </label>
                ))}
              </div>
            )}
          </Field>
          <Toggle
            checked={!doc.textBox.linkedMargins}
            onChange={(v) =>
              update.textBox(
                v
                  ? { linkedMargins: false }
                  : // Collapsing back to one figure takes the largest, since that is the
                    // only choice that cannot move the box closer to an edge than it is now.
                    {
                      linkedMargins: true,
                      margins: uniformMargins(
                        Math.max(
                          doc.textBox.margins.top,
                          doc.textBox.margins.right,
                          doc.textBox.margins.bottom,
                          doc.textBox.margins.left,
                        ),
                      ),
                    },
              )
            }
            label="Set each side separately"
          />
        </Section>

        {/* ---------------------------------------------------------------- */}
        <Section title="Carving" step={5} defaultOpen={false}>
          <Field
            label="Timber"
            hint={TIMBER_HINT(currentTimber)}
          >
            <select
              className="select"
              value={doc.carving.timberId}
              onChange={(e) => update.carving({ timberId: e.target.value })}
            >
              {timberGroups().map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.timbers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                      {t.also ? ` (${t.also})` : ""}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </Field>
          <Field
            label="Grain direction"
            hint="Which way the fibres run on the real board. This decides which way half the cuts are made, and it is the one thing a photograph cannot tell the app."
          >
            <Slider
              value={doc.carving.grainDeg}
              min={0}
              max={175}
              step={5}
              onChange={(v) => update.carving({ grainDeg: v })}
              format={(v) =>
                v === 0 ? "along the width" : v === 90 ? "up the height" : `${v}°`
              }
            />
          </Field>
          <Field
            label="How you cut the trench"
            hint={
              doc.carving.method === "vtool"
                ? "The parting tool establishes the centre and the walls are opened out to the lines afterwards. Quicker and easier to keep straight, but the trench starts at the tool's own angle and a V tool tears where the grain reverses."
                : "You work in from each drawn edge with a chisel and the two walls converge; the centre line is where they meet, not a line you cut along. This is what Roman capitals are normally cut with."
            }
          >
            <Segmented
              value={doc.carving.method}
              onChange={(v: CarveMethod) => update.carving({ method: v })}
              options={[
                { value: "walls", label: "Chisel, edges in", title: METHOD_LABEL.walls },
                { value: "vtool", label: "V tool first", title: METHOD_LABEL.vtool },
              ]}
            />
          </Field>
          <Field label="Cut">
            <Segmented
              value={doc.carve.mode}
              onChange={(v) => update.carve({ mode: v })}
              options={[
                { value: "incised", label: "Incised" },
                { value: "raised", label: "Raised" },
              ]}
            />
          </Field>
          <Field label="Tool profile">
            <Segmented
              value={doc.carve.profile}
              onChange={(v) => update.carve({ profile: v })}
              options={[
                { value: "v", label: "V groove" },
                { value: "u", label: "Round" },
                { value: "flat", label: "Flat" },
              ]}
            />
          </Field>
          {doc.carve.profile === "v" && (
            <Field
              label="Included angle"
              hint="A narrower bit cuts deeper for the same stroke width"
            >
              <Slider
                value={doc.carve.bitAngle}
                min={20}
                max={140}
                step={5}
                onChange={(v) => update.carve({ bitAngle: v })}
                format={(v) => `${v}°`}
              />
            </Field>
          )}
          {doc.carve.profile !== "v" && (
            <Field
              label={doc.carve.profile === "u" ? "Nose radius" : "Bevel width"}
            >
              <LengthInput
                mm={doc.carve.radiusMm}
                unit={unit}
                onChange={(mm) => update.carve({ radiusMm: mm })}
                min={0.2}
                max={50}
              />
            </Field>
          )}
          <Field label="Maximum depth">
            <LengthInput
              mm={doc.carve.maxDepthMm}
              unit={unit}
              onChange={(mm) => update.carve({ maxDepthMm: mm })}
              min={0.2}
              max={Math.max(1, dims.thicknessMm * 0.8)}
            />
          </Field>
        </Section>

        {/* ---------------------------------------------------------------- */}
        <Section title="Finish and light" step={6} defaultOpen={false}>
          {props.hasImage && (
            <Toggle
              checked={doc.appearance.usePhoto}
              onChange={(v) => update.appearance({ usePhoto: v })}
              label="Carve into the photographed timber"
            />
          )}
          {(!props.hasImage || !doc.appearance.usePhoto) && (
            <>
              <Row>
                <Field label="Light grain">
                  <ColourInput
                    value={rgbToHex(doc.appearance.wood.light)}
                    onChange={(v) => update.wood({ light: hexToRgb(v) })}
                  />
                </Field>
                <Field label="Dark grain">
                  <ColourInput
                    value={rgbToHex(doc.appearance.wood.dark)}
                    onChange={(v) => update.wood({ dark: hexToRgb(v) })}
                  />
                </Field>
              </Row>
              <Field label="Grain direction">
                <Slider
                  value={Math.round(
                    (doc.appearance.wood.angle * 180) / Math.PI,
                  )}
                  min={0}
                  max={180}
                  onChange={(v) => update.wood({ angle: (v * Math.PI) / 180 })}
                  format={(v) => `${v}°`}
                />
              </Field>
              <Field label="Ring density">
                <Slider
                  value={doc.appearance.wood.ringDensity}
                  min={1}
                  max={30}
                  onChange={(v) => update.wood({ ringDensity: v })}
                  format={(v) => `${v} / 100 mm`}
                />
              </Field>
            </>
          )}

          <Field label="Letter paint or stain">
            <ColourInput
              value={doc.appearance.letterColour}
              onChange={(v) => update.appearance({ letterColour: v })}
            />
          </Field>
          <Field label="Paint coverage" hint="0% leaves bare timber in the cut">
            <Slider
              value={Math.round(doc.appearance.letterOpacity * 100)}
              min={0}
              max={100}
              onChange={(v) => update.appearance({ letterOpacity: v / 100 })}
              format={(v) => `${v}%`}
            />
          </Field>

          <Field
            label="Light direction"
            hint="Drag the pad, or drag straight on the workpiece"
          >
            <div className="light-controls">
              <LightPad
                azimuth={doc.light.azimuth}
                elevation={doc.light.elevation}
                onChange={(azimuth, elevation) =>
                  update.light({ azimuth, elevation })
                }
              />
              <div className="light-sliders">
                <label>Height</label>
                <Slider
                  value={Math.round((doc.light.elevation * 180) / Math.PI)}
                  min={2}
                  max={89}
                  onChange={(v) =>
                    update.light({ elevation: (v * Math.PI) / 180 })
                  }
                  format={(v) => `${v}°`}
                />
                <label>Strength</label>
                <Slider
                  value={doc.light.intensity}
                  min={0.2}
                  max={2}
                  step={0.05}
                  onChange={(v) => update.light({ intensity: v })}
                  format={(v) => v.toFixed(2)}
                />
                <label>Fill light</label>
                <Slider
                  value={doc.light.ambient}
                  min={0}
                  max={0.8}
                  step={0.01}
                  onChange={(v) => update.light({ ambient: v })}
                  format={(v) => v.toFixed(2)}
                />
                <label>Sheen</label>
                <Slider
                  value={doc.light.specular}
                  min={0}
                  max={0.8}
                  step={0.01}
                  onChange={(v) => update.light({ specular: v })}
                  format={(v) => v.toFixed(2)}
                />
              </div>
            </div>
          </Field>
          <Toggle
            checked={props.animate}
            onChange={props.onAnimate}
            label="Orbit the light"
          />
          {props.animate && (
            <Field label="Orbit speed">
              <Slider
                value={props.animateSpeed}
                min={0.1}
                max={2.5}
                step={0.05}
                onChange={props.onAnimateSpeed}
                format={(v) => `${v.toFixed(2)} rad/s`}
              />
            </Field>
          )}
        </Section>

        {/* ---------------------------------------------------------------- */}
        <Section title="Template" step={7} defaultOpen={false}>
          <Field label="Letters drawn as">
            <Segmented
              value={doc.template.letterStyle}
              onChange={(v) => update.template({ letterStyle: v })}
              options={[
                { value: "outline", label: "Outline" },
                { value: "both", label: "Tinted" },
                { value: "filled", label: "Solid" },
              ]}
            />
          </Field>
          <Toggle
            checked={doc.template.showRulers}
            onChange={(v) => update.template({ showRulers: v })}
            label="Rulers off both datum edges"
          />
          <Toggle
            checked={doc.template.showDimensions}
            onChange={(v) => update.template({ showDimensions: v })}
            label="Overall dimensions"
          />
          <Toggle
            checked={doc.template.showBaselines}
            onChange={(v) => update.template({ showBaselines: v })}
            label="Baselines and cap heights"
          />
          <Toggle
            checked={doc.template.showTextBox}
            onChange={(v) => update.template({ showTextBox: v })}
            label="Text area"
          />
          <Toggle
            checked={doc.template.showCentreLines}
            onChange={(v) => update.template({ showCentreLines: v })}
            label="Centre lines"
          />
          <Toggle
            checked={doc.template.showGrid}
            onChange={(v) => update.template({ showGrid: v })}
            label="Squared grid"
          />
          <Toggle
            checked={doc.template.showOutline}
            onChange={(v) => update.template({ showOutline: v })}
            label="Workpiece outline"
          />
          {unit === "in" && (
            <Toggle
              checked={doc.template.fractional}
              onChange={(v) => update.template({ fractional: v })}
              label="Fractional inches"
            />
          )}
        </Section>

        {/* ---------------------------------------------------------------- */}
        <Section title="Printing" step={8} defaultOpen={false}>
          <Field label="Scale">
            <Segmented
              value={doc.print.scaleMode}
              onChange={(v) => update.print({ scaleMode: v })}
              options={[
                { value: "actual", label: "Actual size" },
                { value: "fit", label: "Fit one page" },
              ]}
            />
          </Field>
          <Field label="Paper">
            <select
              className="select"
              value={doc.print.page}
              onChange={(e) =>
                update.print({ page: e.target.value as PageSizeId })
              }
            >
              {Object.entries(PAGE_SIZES).map(([id, p]) => (
                <option key={id} value={id}>
                  {p.label}
                </option>
              ))}
            </select>
          </Field>
          <Toggle
            checked={doc.print.landscape}
            onChange={(v) => update.print({ landscape: v })}
            label="Landscape"
          />
          <Row>
            <Field label="Printer margin">
              <LengthInput
                mm={doc.print.marginMm}
                unit={unit}
                onChange={(mm) => update.print({ marginMm: mm })}
                min={0}
                max={40}
              />
            </Field>
            <Field label="Tile overlap">
              <LengthInput
                mm={doc.print.overlapMm}
                unit={unit}
                onChange={(mm) => update.print({ overlapMm: mm })}
                min={0}
                max={60}
              />
            </Field>
          </Row>
        </Section>

        {/* ---------------------------------------------------------------- */}
        <Section title="Project" step={9} defaultOpen={false}>
          <Field label="Name">
            <input
              className="text-line"
              value={doc.name}
              onChange={(e) => update.set({ name: e.target.value })}
            />
          </Field>
          <p className="save-state">
            {props.saveState === "saving"
              ? "Saving…"
              : props.saveState === "saved"
                ? "Saved in this browser"
                : "Changes save automatically"}
          </p>
          <p className="hint">
            This project reopens automatically next time. “Reset” at the top of
            the panel clears it back to defaults; “New” starts a second project
            and leaves this one in the list below.
          </p>

          <Row>
            <Button onClick={props.onNewProject} full>
              New
            </Button>
            <Button onClick={props.onExportProject} full>
              Export
            </Button>
          </Row>
          <Button onClick={props.onResetAll} variant="danger" full>
            Reset everything to defaults
          </Button>
          <input
            ref={projectFileRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) props.onImportProject(f);
              e.target.value = "";
            }}
          />
          <Button onClick={() => projectFileRef.current?.click()} full>
            Import a project file…
          </Button>

          {props.projects.length > 0 && (
            <div className="project-list">
              {props.projects.map((p) => (
                <div
                  key={p.id}
                  className={`project${p.id === props.currentId ? " active" : ""}`}
                >
                  <button
                    className="project-open"
                    onClick={() => props.onOpenProject(p.id)}
                  >
                    {p.thumbnail ? (
                      <img src={p.thumbnail} alt="" />
                    ) : (
                      <span className="project-noimg" aria-hidden />
                    )}
                    <span>
                      <strong>{p.name}</strong>
                      <em>{new Date(p.updatedAt).toLocaleString()}</em>
                    </span>
                  </button>
                  <button
                    className="project-del"
                    title="Delete"
                    onClick={() => props.onDeleteProject(p.id)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </Section>

        <footer className="side-foot">
          <p>
            Everything runs in this browser. No photo, font or measurement is
            uploaded anywhere.
          </p>
        </footer>
      </div>
    </aside>
  );
}

function rgbToHex(rgb: [number, number, number]): string {
  return `#${rgb
    .map((c) =>
      Math.max(0, Math.min(255, Math.round(c)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex.trim());
  if (!m) return [180, 140, 96];
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}
