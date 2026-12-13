import { applyMasks, maskRegion, type MaskKind, type MaskRegion } from '@despawn/compose';
import type { Source } from '@despawn/render';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
} from 'react';
import { Button, Field, Segmented } from './components.js';
import type { Key } from './i18n.js';

const NO_MASKS: readonly MaskRegion[] = [];
type Point = readonly [number, number];

interface MaskEditorProps {
  source: Source;
  masks: Readonly<Partial<Record<number, readonly MaskRegion[]>>>;
  onChange: (page: number, masks: readonly MaskRegion[]) => void;
  tr: (key: Key) => string;
}

/** Edits masks on the original page so they stay attached when its print position changes. */
export function MaskEditor({ source, masks, onChange, tr }: MaskEditorProps) {
  const [page, setPage] = useState(0);
  const [kind, setKind] = useState<MaskKind>('black');
  const regions = masks[page] ?? NO_MASKS;
  return (
    <section className="card mask-editor" aria-label={tr('mask.title')}>
      {source.pageCount > 1 ? (
        <label className="field">
          {tr('mask.page')}
          <select
            className="input"
            value={page}
            onChange={(event) => setPage(Number(event.target.value))}
            data-testid="mask-page"
          >
            {Array.from({ length: source.pageCount }, (_, index) => (
              <option key={index} value={index}>
                {tr('prepare.page')} {index + 1}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <Field label={tr('mask.kind')}>
        <Segmented<MaskKind>
          name="mask-kind"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'black', label: tr('mask.black') },
            { value: 'blur', label: tr('mask.blur') },
          ]}
        />
      </Field>
      <p className="small">{tr('mask.help')}</p>
      <MaskSurface
        key={page}
        source={source}
        page={page}
        kind={kind}
        masks={regions}
        onAdd={(region) => onChange(page, [...regions, region])}
        tr={tr}
      />
      <Button
        disabled={regions.length === 0}
        onClick={() => onChange(page, regions.slice(0, -1))}
        testId="mask-undo"
      >
        {tr('mask.undo')}
      </Button>
    </section>
  );
}

function point(event: PointerEvent<HTMLCanvasElement>): Point {
  const rect = event.currentTarget.getBoundingClientRect();
  return [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height];
}

function MaskSurface({
  source,
  page,
  kind,
  masks,
  onAdd,
  tr,
}: {
  source: Source;
  page: number;
  kind: MaskKind;
  masks: readonly MaskRegion[];
  onAdd: (region: MaskRegion) => void;
  tr: MaskEditorProps['tr'];
}) {
  const original = useRef<HTMLCanvasElement | null>(null);
  const preview = useRef<HTMLCanvasElement | null>(null);
  const start = useRef<{ id: number; point: Point } | null>(null);
  const [loaded, setLoaded] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [draft, setDraft] = useState<MaskRegion | null>(null);

  useEffect(() => {
    let cancelled = false;
    void source.renderPage(page, 80).then(
      ({ canvas }) => {
        if (cancelled) {
          canvas.width = canvas.height = 0;
          return;
        }
        original.current = canvas;
        setLoaded('ready');
      },
      () => {
        if (!cancelled) setLoaded('failed');
      },
    );
    return () => {
      cancelled = true;
      const canvas = original.current;
      if (canvas !== null) canvas.width = canvas.height = 0;
      original.current = null;
    };
  }, [source, page]);

  useLayoutEffect(() => {
    const sourceCanvas = original.current;
    const canvas = preview.current;
    if (sourceCanvas === null || canvas === null) return;
    canvas.width = sourceCanvas.width;
    canvas.height = sourceCanvas.height;
    const context = canvas.getContext('2d');
    if (context === null) return;
    context.drawImage(sourceCanvas, 0, 0);
    applyMasks(canvas, masks);
    if (draft !== null) {
      const { left, top, right, bottom } = draft;
      context.strokeStyle = '#00a9ff';
      context.lineWidth = 3;
      context.strokeRect(
        left * canvas.width,
        top * canvas.height,
        (right - left) * canvas.width,
        (bottom - top) * canvas.height,
      );
    }
  }, [loaded, masks, draft]);

  const cancelDrag = (): void => {
    start.current = null;
    setDraft(null);
  };
  const addByCoordinates = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const fraction = (name: string): number => Number(values.get(name)) / 100;
    const region = maskRegion(
      kind,
      [fraction('left'), fraction('top')],
      [fraction('right'), fraction('bottom')],
    );
    if (region !== null) onAdd(region);
  };

  return loaded === 'ready' ? (
    <>
      <canvas
        className="mask-canvas"
        ref={preview}
        data-testid="mask-canvas"
        data-page={page}
        aria-label={tr('mask.title')}
        onPointerDown={(event) => {
          if (event.button !== 0 || start.current !== null) return;
          start.current = { id: event.pointerId, point: point(event) };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const from = start.current;
          if (from?.id === event.pointerId) setDraft(maskRegion(kind, from.point, point(event)));
        }}
        onPointerUp={(event) => {
          const from = start.current;
          if (from?.id !== event.pointerId) return;
          const region = maskRegion(kind, from.point, point(event));
          cancelDrag();
          if (region !== null) onAdd(region);
        }}
        onPointerCancel={cancelDrag}
        onLostPointerCapture={cancelDrag}
      />
      <details>
        <summary>{tr('mask.coordinates')}</summary>
        <form className="mask-coordinates" onSubmit={addByCoordinates}>
          {(['left', 'top', 'right', 'bottom'] as const).map((name) => (
            <label key={name}>
              {tr(`mask.${name}`)}
              <input
                className="input"
                type="number"
                name={name}
                min={0}
                max={100}
                step="any"
                required
              />
            </label>
          ))}
          <Button type="submit">{tr('mask.add')}</Button>
        </form>
      </details>
    </>
  ) : (
    <p role="status">{tr(`mask.${loaded}`)}</p>
  );
}
