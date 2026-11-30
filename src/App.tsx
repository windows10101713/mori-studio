import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { Canvas } from '@react-three/fiber';
import { Grid, OrbitControls, TransformControls } from '@react-three/drei';
import { CanvasTexture, DoubleSide, SRGBColorSpace } from 'three';
import type { Group, Mesh } from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import {
  Box,
  Brush,
  Circle,
  Copy,
  Download,
  Eraser,
  Eye,
  EyeOff,
  Focus,
  FolderOpen,
  Hand,
  Home,
  LayoutGrid,
  Layers3,
  Magnet,
  Minus,
  MousePointer2,
  PaintBucket,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Sparkles,
  Square,
  Trash2,
  Type,
  Undo2,
} from 'lucide-react';

type Mode = 'model' | 'draw';
type Shape = 'cube' | 'sphere' | 'cylinder' | 'cone' | 'pyramid' | 'torus' | 'knot' | 'octahedron' | 'text';
type Tool = 'pen' | 'eraser' | 'line' | 'rectangle' | 'ellipse' | 'fill' | 'text';
type ModelItem = {
  id: string;
  name: string;
  shape: Shape;
  color: string;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  text?: string;
  hidden?: boolean;
};
type StudioProject = { version: 1; items: ModelItem[]; drawing: string | null };
type Point = { x: number; y: number };

const palette = ['#7b8cff', '#ff9776', '#f4c95d', '#72c7a6', '#cf91da', '#343947'];
const shapeNames: Record<Shape, string> = {
  cube: '큐브',
  sphere: '구',
  cylinder: '원기둥',
  cone: '원뿔',
  pyramid: '피라미드',
  torus: '도넛',
  knot: '매듭',
  octahedron: '팔면체',
  text: '텍스트',
};
const shapeGlyphs: Record<Shape, string> = {
  cube: '▧',
  sphere: '●',
  cylinder: '▰',
  cone: '▲',
  pyramid: '◆',
  torus: '◎',
  knot: '✧',
  octahedron: '⬡',
  text: 'T',
};

function createItem(shape: Shape, number: number, existing: ModelItem[] = []): ModelItem {
  const candidates: [number, number, number][] = [[0, 0.6, 0]];
  for (const radius of [2, 4, 6, 8, 10]) {
    candidates.push(
      [radius, 0.6, 0], [-radius, 0.6, 0], [0, 0.6, radius], [0, 0.6, -radius],
      [radius, 0.6, radius], [-radius, 0.6, radius], [radius, 0.6, -radius], [-radius, 0.6, -radius],
    );
  }
  const position: [number, number, number] = candidates.find(([x, , z]) => existing.every((item) => {
    const dx = item.position[0] - x;
    const dz = item.position[2] - z;
    return dx * dx + dz * dz >= 3.24;
  })) ?? [number * 2, 0.6, 0];

  return {
    id: crypto.randomUUID(),
    name: `${shapeNames[shape]} ${number}`,
    shape,
    color: palette[(number - 1) % palette.length],
    position,
    rotation: shape === 'pyramid' ? [0, Math.PI / 4, 0] : [0, 0, 0],
    scale: [1, 1, 1],
    ...(shape === 'text' ? { text: '텍스트 입력' } : {}),
  };
}

function isModelItem(value: unknown): value is ModelItem {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  const shapes = Object.keys(shapeNames);
  const isVector = (vector: unknown) => Array.isArray(vector) && vector.length === 3 && vector.every((part) => typeof part === 'number' && Number.isFinite(part));
  return typeof item.id === 'string'
    && typeof item.name === 'string'
    && typeof item.shape === 'string'
    && shapes.includes(item.shape)
    && typeof item.color === 'string'
    && /^#[\da-f]{6}$/i.test(item.color)
    && isVector(item.position)
    && isVector(item.rotation)
    && isVector(item.scale)
    && (item.text === undefined || typeof item.text === 'string');
}

function isStudioProject(value: unknown): value is StudioProject {
  if (!value || typeof value !== 'object') return false;
  const project = value as Record<string, unknown>;
  return project.version === 1
    && Array.isArray(project.items)
    && project.items.every(isModelItem)
    && (project.drawing === null || (typeof project.drawing === 'string' && project.drawing.startsWith('data:image/png;base64,')));
}

function readSavedItems(): ModelItem[] {
  try {
    const saved = localStorage.getItem('mori-model');
    return saved ? (JSON.parse(saved) as ModelItem[]) : [createItem('cube', 1)];
  } catch {
    return [createItem('cube', 1)];
  }
}

function ModelMesh({
  item,
  selected,
  transformMode,
  snap,
  onSelect,
  onTransformEnd,
}: {
  item: ModelItem;
  selected: boolean;
  transformMode: 'translate' | 'rotate' | 'scale';
  snap: boolean;
  onSelect: () => void;
  onTransformEnd: (mesh: Mesh) => void;
}) {
  const [meshObject, setMeshObject] = useState<Mesh | null>(null);
  const textTexture = useMemo(() => {
    if (item.shape !== 'text') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 256;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = item.color;
    context.font = 'bold 144px "Gowun Dodum", sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(item.text || '텍스트', canvas.width / 2, canvas.height / 2, canvas.width - 32);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
  }, [item.color, item.shape, item.text]);
  useEffect(() => () => textTexture?.dispose(), [textTexture]);

  const geometry = item.shape === 'text' ? <planeGeometry args={[3, 0.75]} /> : {
    cube: <boxGeometry args={[1.1, 1.1, 1.1]} />,
    sphere: <sphereGeometry args={[0.62, 32, 24]} />,
    cylinder: <cylinderGeometry args={[0.52, 0.52, 1.15, 32]} />,
    cone: <coneGeometry args={[0.62, 1.2, 32]} />,
    pyramid: <coneGeometry args={[0.72, 1.15, 4]} />,
    torus: <torusGeometry args={[0.45, 0.18, 16, 48]} />,
    knot: <torusKnotGeometry args={[0.4, 0.14, 100, 12]} />,
    octahedron: <octahedronGeometry args={[0.72]} />,
    text: <planeGeometry args={[3, 0.75]} />,
  }[item.shape];

  const mesh = (
    <mesh
      ref={setMeshObject}
      position={item.position}
      rotation={item.rotation}
      scale={item.scale}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
      castShadow
      receiveShadow
    >
      {geometry}
      {item.shape === 'text'
        ? <meshBasicMaterial map={textTexture} transparent side={DoubleSide} />
        : <meshStandardMaterial color={item.color} roughness={0.42} />}
    </mesh>
  );

  if (item.hidden) return null;
  if (!selected) return mesh;
  return (
    <>
      {mesh}
      {meshObject && (
        <TransformControls
          object={meshObject}
          mode={transformMode}
          translationSnap={snap ? 0.5 : null}
          rotationSnap={snap ? Math.PI / 12 : null}
          scaleSnap={snap ? 0.25 : null}
          onMouseUp={() => onTransformEnd(meshObject)}
        />
      )}
    </>
  );
}

function floodFill(image: ImageData, startX: number, startY: number, hex: string) {
  const { width, height, data } = image;
  if (startX < 0 || startY < 0 || startX >= width || startY >= height) return;
  const fill = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  const origin = (startY * width + startX) * 4;
  const target = [data[origin], data[origin + 1], data[origin + 2]];
  if (Math.abs(target[0] - fill[0]) < 24 && Math.abs(target[1] - fill[1]) < 24 && Math.abs(target[2] - fill[2]) < 24) return;
  const matches = (index: number) => Math.abs(data[index] - target[0]) < 24
    && Math.abs(data[index + 1] - target[1]) < 24
    && Math.abs(data[index + 2] - target[2]) < 24;
  const stack = [startX, startY];
  while (stack.length) {
    const y = stack.pop() as number;
    const x = stack.pop() as number;
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    const index = (y * width + x) * 4;
    if (!matches(index)) continue;
    data[index] = fill[0];
    data[index + 1] = fill[1];
    data[index + 2] = fill[2];
    data[index + 3] = 255;
    stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1);
  }
}

function DrawingCanvas({
  tool,
  color,
  brushSize,
  textValue,
  initialDrawing,
  loadRevision,
  onCanvasChange,
  onHistoryChange,
  canvasRef,
}: {
  tool: Tool;
  color: string;
  brushSize: number;
  textValue: string;
  initialDrawing: string | null;
  loadRevision: number;
  onCanvasChange: (data: string) => void;
  onHistoryChange: (undo: () => void, redo: () => void, clear: () => void) => void;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
}) {
  const drawing = useRef(false);
  const start = useRef<Point | null>(null);
  const snapshot = useRef<ImageData | null>(null);
  const history = useRef<ImageData[]>([]);
  const future = useRef<ImageData[]>([]);
  const initialDrawingRef = useRef(initialDrawing);
  initialDrawingRef.current = initialDrawing;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const bounds = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(bounds.width * ratio);
    canvas.height = Math.round(bounds.height * ratio);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return;
    context.scale(ratio, ratio);
    context.fillStyle = '#fff';
    context.fillRect(0, 0, bounds.width, bounds.height);
    const savedDrawing = initialDrawingRef.current;
    if (savedDrawing) {
      const image = new Image();
      image.onload = () => context.drawImage(image, 0, 0, bounds.width, bounds.height);
      image.src = savedDrawing;
    }
    history.current = [];
    future.current = [];
  }, [canvasRef, loadRevision]);

  const commitCanvas = (canvas: HTMLCanvasElement) => {
    onCanvasChange(canvas.toDataURL('image/png'));
  };

  const undo = useCallback(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    const previous = history.current.pop();
    if (!canvas || !context || !previous) return;
    future.current.push(context.getImageData(0, 0, canvas.width, canvas.height));
    context.putImageData(previous, 0, 0);
    commitCanvas(canvas);
  }, [canvasRef]);

  const redo = useCallback(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    const next = future.current.pop();
    if (!canvas || !context || !next) return;
    history.current.push(context.getImageData(0, 0, canvas.width, canvas.height));
    context.putImageData(next, 0, 0);
    commitCanvas(canvas);
  }, [canvasRef]);

  const clear = useCallback(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    history.current.push(context.getImageData(0, 0, canvas.width, canvas.height));
    future.current = [];
    context.fillStyle = '#ffffff';
    const ratio = window.devicePixelRatio || 1;
    context.fillRect(0, 0, canvas.width / ratio, canvas.height / ratio);
    commitCanvas(canvas);
  }, [canvasRef]);

  useEffect(() => onHistoryChange(undo, redo, clear), [clear, onHistoryChange, redo, undo]);

  const pointFromEvent = (event: ReactPointerEvent<HTMLCanvasElement>): Point => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };

  const pointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const context = canvas.getContext('2d');
    if (!context) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointFromEvent(event);
    if (tool === 'text') {
      history.current.push(context.getImageData(0, 0, canvas.width, canvas.height));
      future.current = [];
      context.fillStyle = color;
      context.font = `${Math.max(14, brushSize * 4)}px "Gowun Dodum", sans-serif`;
      context.textBaseline = 'top';
      context.fillText(textValue || '텍스트', point.x, point.y);
      commitCanvas(canvas);
      return;
    }
    if (tool === 'fill') {
      const ratio = window.devicePixelRatio || 1;
      const image = context.getImageData(0, 0, canvas.width, canvas.height);
      history.current.push(context.getImageData(0, 0, canvas.width, canvas.height));
      future.current = [];
      floodFill(image, Math.floor(point.x * ratio), Math.floor(point.y * ratio), color);
      context.putImageData(image, 0, 0);
      commitCanvas(canvas);
      return;
    }
    drawing.current = true;
    start.current = point;
    snapshot.current = context.getImageData(0, 0, canvas.width, canvas.height);
    history.current.push(snapshot.current);
    future.current = [];
    context.beginPath();
    context.moveTo(start.current.x, start.current.y);
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.lineWidth = brushSize;
    context.strokeStyle = tool === 'eraser' ? '#ffffff' : color;
  };

  const pointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !start.current) return;
    const canvas = event.currentTarget;
    const context = canvas.getContext('2d');
    if (!context) return;
    const point = pointFromEvent(event);
    if (tool === 'line' || tool === 'rectangle' || tool === 'ellipse') {
      if (snapshot.current) context.putImageData(snapshot.current, 0, 0);
      context.beginPath();
      if (tool === 'line') {
        context.moveTo(start.current.x, start.current.y);
        context.lineTo(point.x, point.y);
        context.stroke();
      } else if (tool === 'ellipse') {
        context.ellipse(
          (start.current.x + point.x) / 2,
          (start.current.y + point.y) / 2,
          Math.abs(point.x - start.current.x) / 2,
          Math.abs(point.y - start.current.y) / 2,
          0, 0, Math.PI * 2,
        );
        context.stroke();
      } else {
        context.strokeRect(start.current.x, start.current.y, point.x - start.current.x, point.y - start.current.y);
      }
      return;
    }
    context.lineTo(point.x, point.y);
    context.stroke();
  };

  const pointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !start.current) return;
    pointerMove(event);
    drawing.current = false;
    start.current = null;
    snapshot.current = null;
    commitCanvas(event.currentTarget);
  };

  return (
    <canvas
      ref={canvasRef}
      className="drawing-canvas"
      aria-label="그림 그리기 캔버스"
      onPointerDown={pointerDown}
      onPointerMove={pointerMove}
      onPointerUp={pointerUp}
      onPointerCancel={pointerUp}
    />
  );
}

export default function App() {
  const [mode, setMode] = useState<Mode>('model');
  const [items, setItems] = useState<ModelItem[]>(readSavedItems);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [transformMode, setTransformMode] = useState<'translate' | 'rotate' | 'scale'>('translate');
  const [snap, setSnap] = useState(false);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState('#343947');
  const [brushSize, setBrushSize] = useState(6);
  const [textValue, setTextValue] = useState('텍스트');
  const [drawingData, setDrawingData] = useState<string | null>(() => localStorage.getItem('mori-drawing'));
  const [drawingLoadRevision, setDrawingLoadRevision] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const projectFileRef = useRef<HTMLInputElement>(null);
  const modelGroupRef = useRef<Group>(null);
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const itemsRef = useRef(items);
  const undoStack = useRef<ModelItem[][]>([]);
  const redoStack = useRef<ModelItem[][]>([]);
  const historyActions = useRef<{ undo: () => void; redo: () => void; clear: () => void }>({ undo: () => {}, redo: () => {}, clear: () => {} });
  const selected = items.find((item) => item.id === selectedId);

  const updateItems = (update: (current: ModelItem[]) => ModelItem[]) => {
    const current = itemsRef.current;
    const next = update(current);
    if (next === current) return;
    undoStack.current.push(current);
    if (undoStack.current.length > 100) undoStack.current.shift();
    redoStack.current = [];
    itemsRef.current = next;
    setItems(next);
  };

  const undoItems = () => {
    const previous = undoStack.current.pop();
    if (!previous) return;
    redoStack.current.push(itemsRef.current);
    itemsRef.current = previous;
    setItems(previous);
    if (selectedId && !previous.some((item) => item.id === selectedId)) setSelectedId(null);
  };

  const redoItems = () => {
    const next = redoStack.current.pop();
    if (!next) return;
    undoStack.current.push(itemsRef.current);
    itemsRef.current = next;
    setItems(next);
    if (selectedId && !next.some((item) => item.id === selectedId)) setSelectedId(null);
  };

  const persistDrawing = useCallback((data: string | null) => {
    setDrawingData(data);
    try {
      if (data) localStorage.setItem('mori-drawing', data);
      else localStorage.removeItem('mori-drawing');
    } catch (error) {
      console.error('그림판 자동 저장에 실패했습니다.', error);
      window.alert('브라우저 저장 공간이 부족해 그림을 자동 저장하지 못했습니다. 프로젝트 파일로 저장해 주세요.');
    }
  }, []);

  const focusOn = (position: [number, number, number], distance?: number) => {
    const controls = controlsRef.current;
    if (!controls) return;
    const offset = controls.object.position.clone().sub(controls.target);
    if (distance !== undefined) offset.setLength(distance);
    controls.target.set(...position);
    controls.object.position.copy(controls.target).add(offset);
    controls.update();
  };

  const frameScene = (sceneItems: ModelItem[] = items) => {
    const controls = controlsRef.current;
    if (!controls) return;
    if (sceneItems.length === 0) {
      controls.target.set(0, 0.6, 0);
      controls.object.position.set(5, 4.5, 6);
      controls.update();
      return;
    }

    const xs = sceneItems.map((item) => item.position[0]);
    const zs = sceneItems.map((item) => item.position[2]);
    const center: [number, number, number] = [
      (Math.min(...xs) + Math.max(...xs)) / 2,
      0.6,
      (Math.min(...zs) + Math.max(...zs)) / 2,
    ];
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs), 3);
    const direction = controls.object.position.clone().sub(controls.target).normalize();
    controls.target.set(...center);
    controls.object.position.copy(controls.target).add(direction.multiplyScalar(Math.max(6, span * 1.8)));
    controls.update();
  };

  const arrangeScene = () => {
    if (items.length === 0) return;
    const columns = Math.ceil(Math.sqrt(items.length));
    const rows = Math.ceil(items.length / columns);
    const arranged = items.map((item, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      return {
        ...item,
        position: [
          (column - (columns - 1) / 2) * 2.25,
          0.6,
          (row - (rows - 1) / 2) * 2.25,
        ] as [number, number, number],
      };
    });
    updateItems(() => arranged);
    requestAnimationFrame(() => frameScene(arranged));
  };

  const zoomCamera = (factor: number) => {
    const controls = controlsRef.current;
    if (!controls) return;
    controls.object.position.sub(controls.target).multiplyScalar(factor).add(controls.target);
    controls.update();
  };

  useEffect(() => {
    localStorage.setItem('mori-model', JSON.stringify(items));
  }, [items]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.ctrlKey || event.metaKey) {
        const key = event.key.toLowerCase();
        if (key === 'z') {
          event.preventDefault();
          if (mode === 'draw') historyActions.current.undo();
          else if (event.shiftKey) redoItems();
          else undoItems();
        } else if (key === 'd' && mode === 'model') {
          event.preventDefault();
          duplicateSelected();
        } else if (key === 'y') {
          event.preventDefault();
          if (mode === 'draw') historyActions.current.redo();
          else redoItems();
        }
        return;
      }
      if (mode !== 'model') return;
      if (event.key === '1') setTransformMode('translate');
      else if (event.key === '2') setTransformMode('rotate');
      else if (event.key === '3') setTransformMode('scale');
      else if (event.key === 'Escape') setSelectedId(null);
      else if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId) {
        updateItems((current) => current.filter((item) => item.id !== selectedId));
        setSelectedId(null);
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [mode, selectedId]);

  const addShape = (shape: Shape) => {
    const item = createItem(shape, items.length + 1, items);
    updateItems((current) => [...current, item]);
    setSelectedId(item.id);
    focusOn(item.position, 6.5);
  };

  const duplicateSelected = () => {
    const source = itemsRef.current.find((item) => item.id === selectedId);
    if (!source) return;
    const copy: ModelItem = {
      ...source,
      id: crypto.randomUUID(),
      name: `${source.name} 복사`,
      position: [source.position[0] + 1.5, source.position[1], source.position[2] + 1.5],
    };
    updateItems((current) => [...current, copy]);
    setSelectedId(copy.id);
    focusOn(copy.position, 6.5);
  };

  const removeSelected = () => {
    if (!selectedId) return;
    updateItems((current) => current.filter((item) => item.id !== selectedId));
    setSelectedId(null);
  };

  const updateSelected = (mesh: Mesh) => {
    updateItems((current) => current.map((item) => item.id === selectedId
      ? {
          ...item,
          position: [mesh.position.x, mesh.position.y, mesh.position.z],
          rotation: [mesh.rotation.x, mesh.rotation.y, mesh.rotation.z],
          scale: [mesh.scale.x, mesh.scale.y, mesh.scale.z],
        }
      : item));
  };

  const downloadDrawing = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = 'mori-drawing.png';
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const exportGlb = () => {
    // 선택 기즈모가 결과물에 섞이지 않도록 선택 해제 후 다음 프레임에 내보냅니다.
    setSelectedId(null);
    window.setTimeout(() => {
      const group = modelGroupRef.current;
      if (!group || group.children.length === 0) {
        window.alert('내보낼 오브젝트가 없습니다.');
        return;
      }
      new GLTFExporter().parse(
        group,
        (result) => {
          const blob = new Blob([result as ArrayBuffer], { type: 'model/gltf-binary' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.download = 'mori-scene.glb';
          link.href = url;
          link.click();
          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        },
        (error) => {
          console.error('glTF 내보내기 실패', error);
          window.alert('glTF 내보내기에 실패했습니다.');
        },
        { binary: true },
      );
    }, 120);
  };

  const saveProject = () => {
    const project: StudioProject = { version: 1, items, drawing: drawingData };
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.download = 'mori-project.mori';
    link.href = url;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const loadProject = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    try {
      const project: unknown = JSON.parse(await file.text());
      if (!isStudioProject(project)) {
        window.alert('Mori 프로젝트 파일이 아니거나 파일 내용이 올바르지 않습니다.');
        return;
      }
      itemsRef.current = project.items;
      undoStack.current = [];
      redoStack.current = [];
      setItems(project.items);
      setSelectedId(null);
      persistDrawing(project.drawing);
      setDrawingLoadRevision((revision) => revision + 1);
      setMode('model');
    } catch (error) {
      console.error('프로젝트를 불러오지 못했습니다.', error);
      window.alert('프로젝트 파일을 읽지 못했습니다. 파일이 손상되지 않았는지 확인해 주세요.');
    }
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" aria-label="Mori Studio 홈">
          <span className="brand-mark"><Sparkles size={18} /></span>
          <span>mori<span className="brand-light"> studio</span></span>
        </a>
        <div className="topbar-center">
          <div className="mode-switch" role="tablist" aria-label="작업 모드">
            <button className={mode === 'model' ? 'mode-tab active' : 'mode-tab'} onClick={() => setMode('model')} role="tab" aria-selected={mode === 'model'}>
              <Box size={16} /> 3D 스튜디오
            </button>
            <button className={mode === 'draw' ? 'mode-tab active' : 'mode-tab'} onClick={() => setMode('draw')} role="tab" aria-selected={mode === 'draw'}>
              <Brush size={16} /> 그림판
            </button>
          </div>
        </div>
        <div className="topbar-actions">
          <span className="saved-status"><span className="status-dot" /> 자동 저장됨</span>
          <input ref={projectFileRef} className="hidden-file-input" type="file" accept=".mori,.json,application/json" onChange={loadProject} aria-label="Mori 프로젝트 불러오기" />
          <button className="secondary-button" onClick={() => projectFileRef.current?.click()}><FolderOpen size={15} /> 불러오기</button>
          <button className="primary-button" onClick={saveProject}><Save size={15} /> 프로젝트 저장</button>
          {mode === 'model' && <button className="secondary-button" onClick={exportGlb}><Download size={15} /> glTF 내보내기</button>}
          {mode === 'draw' && <button className="secondary-button" onClick={downloadDrawing}><Download size={15} /> PNG 저장</button>}
        </div>
      </header>

      <div className="workspace">
        {mode === 'model' ? (
          <>
            <aside className="sidebar">
              <div className="panel-heading">
                <div><p className="eyebrow">YOUR WORKSPACE</p><h1>3D 스튜디오</h1></div>
                <div className="history-buttons">
                  <button className="icon-button" title="실행 취소 (Ctrl+Z)" aria-label="실행 취소" disabled={undoStack.current.length === 0} onClick={undoItems}><Undo2 size={16} /></button>
                  <button className="icon-button" title="다시 실행 (Ctrl+Y)" aria-label="다시 실행" disabled={redoStack.current.length === 0} onClick={redoItems}><Redo2 size={16} /></button>
                </div>
              </div>
              <section className="side-section">
                <div className="section-title"><span>도형 추가</span><span className="tiny-label">ADD SHAPE</span></div>
                <div className="shape-grid">
                  {(Object.keys(shapeNames) as Shape[]).map((shape) => (
                    <button className="shape-button" key={shape} onClick={() => addShape(shape)}>
                      <span className={`shape-emoji ${shape}-icon`}>{shapeGlyphs[shape]}</span>
                      <span>{shapeNames[shape]}</span>
                    </button>
                  ))}
                </div>
              </section>
              <section className="side-section">
                <div className="section-title"><span>장면 오브젝트</span><span className="count-badge">{items.length}</span></div>
                <div className="object-list">
                  {items.map((item) => (
                    <button className={selectedId === item.id ? 'object-row selected' : 'object-row'} key={item.id} onClick={() => { setSelectedId(item.id); focusOn(item.position, 6.5); }}>
                      <span className="object-swatch" style={{ backgroundColor: item.color }}><Box size={14} /></span>
                      <span className="object-name">{item.name}</span>
                      <span
                        className={item.hidden ? 'object-visible off' : 'object-visible'}
                        role="button"
                        aria-label={item.hidden ? '레이어 보이기' : '레이어 숨기기'}
                        title={item.hidden ? '보이기' : '숨기기'}
                        onClick={(event) => {
                          event.stopPropagation();
                          updateItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, hidden: !entry.hidden } : entry));
                        }}
                      >
                        {item.hidden ? <EyeOff size={14} /> : <Eye size={14} />}
                      </span>
                    </button>
                  ))}
                  {items.length === 0 && <p className="empty-note">도형을 추가해 작업을 시작해 보세요.</p>}
                </div>
              </section>
              {selected && (
                <section className="side-section properties">
                  <div className="section-title"><span>속성</span><span className="tiny-label">PROPERTIES</span></div>
                  <label className="field-label" htmlFor="object-name">이름</label>
                  <input id="object-name" className="text-input" value={selected.name} onChange={(event) => updateItems((current) => current.map((item) => item.id === selected.id ? { ...item, name: event.target.value } : item))} />
                  {selected.shape === 'text' && (
                    <>
                      <label className="field-label color-label" htmlFor="model-text-content">텍스트 내용</label>
                      <input id="model-text-content" className="text-input" value={selected.text ?? ''} onChange={(event) => updateItems((current) => current.map((item) => item.id === selected.id ? { ...item, text: event.target.value } : item))} />
                    </>
                  )}
                  <div className="field-label color-label">재질 색상</div>
                  <div className="color-row">
                    {palette.map((swatch) => <button key={swatch} className={selected.color === swatch ? 'color-swatch chosen' : 'color-swatch'} style={{ backgroundColor: swatch }} aria-label={`색상 ${swatch}`} onClick={() => updateItems((current) => current.map((item) => item.id === selected.id ? { ...item, color: swatch } : item))} />)}
                    <label className="custom-color" title="사용자 지정 색상"><Plus size={14} /><input type="color" value={selected.color} aria-label="사용자 지정 색상 선택" onChange={(event) => updateItems((current) => current.map((item) => item.id === selected.id ? { ...item, color: event.target.value } : item))} /></label>
                  </div>
                  <button className="secondary-button duplicate-button" onClick={duplicateSelected}><Copy size={14} /> 복제 (Ctrl+D)</button>
                  <button className="delete-button" onClick={removeSelected}><Trash2 size={14} /> 선택한 오브젝트 삭제</button>
                </section>
              )}
              <div className="sidebar-tip"><Sparkles size={15} /><span>도형을 클릭하면 가운데 조종기가 나타나요.<br />색 화살표를 드래그해 움직여 보세요.</span></div>
            </aside>
            <section className="editor-area">
              <div className="editor-toolbar">
                <div className="breadcrumb"><span>내 작업실</span><span className="crumb-slash">/</span><strong>새로운 장면</strong><span className="draft-badge">초안</span></div>
                <div className="toolbar-group">
                  <button className={transformMode === 'translate' ? 'tool-button active labeled-tool' : 'tool-button labeled-tool'} title="이동" aria-label="이동 도구" onClick={() => setTransformMode('translate')}><Hand size={15} /><span>이동</span></button>
                  <button className={transformMode === 'rotate' ? 'tool-button active labeled-tool' : 'tool-button labeled-tool'} title="회전" aria-label="회전 도구" onClick={() => setTransformMode('rotate')}><RotateCcw size={14} /><span>회전</span></button>
                  <button className={transformMode === 'scale' ? 'tool-button active labeled-tool' : 'tool-button labeled-tool'} title="크기 조절" aria-label="크기 조절 도구" onClick={() => setTransformMode('scale')}><MousePointer2 size={14} /><span>크기</span></button>
                  <span className="toolbar-divider" />
                  <button className="tool-button" title="선택한 오브젝트 가운데 보기" aria-label="선택한 오브젝트 가운데 보기" disabled={!selected} onClick={() => selected && focusOn(selected.position, 6.5)}><Focus size={15} /></button>
                  <button className="tool-button" title="전체 장면 보기" aria-label="전체 장면 보기" onClick={() => frameScene()}><Home size={15} /></button>
                  <button className="tool-button" title="오브젝트 겹침 정리" aria-label="오브젝트 겹침 정리" disabled={items.length < 2} onClick={arrangeScene}><LayoutGrid size={15} /></button>
                  <button className={snap ? 'tool-button active labeled-tool' : 'tool-button labeled-tool'} title="격자에 맞춰 이동·회전·크기 조절" aria-pressed={snap} onClick={() => setSnap((value) => !value)}><Magnet size={14} /><span>스냅</span></button>
                  <span className="toolbar-divider" />
                  <button className="tool-button" title="축소" aria-label="축소" onClick={() => zoomCamera(1.2)}><Minus size={15} /></button>
                  <span className="zoom-label">줌</span>
                  <button className="tool-button" title="확대" aria-label="확대" onClick={() => zoomCamera(0.83)}><Plus size={15} /></button>
                </div>
              </div>
              <div className="viewport">
                <Canvas camera={{ position: [5, 4.5, 6], fov: 42 }} shadows onPointerMissed={() => setSelectedId(null)}>
                  <color attach="background" args={['#f5f4f0']} />
                  <ambientLight intensity={1.4} />
                  <directionalLight position={[5, 8, 5]} intensity={2} castShadow />
                  <Grid args={[20, 20]} cellSize={0.5} cellThickness={0.5} cellColor="#d8d8d4" sectionSize={2} sectionThickness={1} sectionColor="#c3c4c0" fadeDistance={25} infiniteGrid />
                  <group ref={modelGroupRef}>
                    {items.map((item) => <ModelMesh key={item.id} item={item} selected={selectedId === item.id} transformMode={transformMode} snap={snap} onSelect={() => { setSelectedId(item.id); focusOn(item.position, 6.5); }} onTransformEnd={updateSelected} />)}
                  </group>
                      <OrbitControls ref={controlsRef} makeDefault target={[0, 0.6, 0]} minDistance={2.5} maxDistance={24} maxPolarAngle={Math.PI / 2 - 0.04} enableDamping />
                </Canvas>
                <div className="viewport-label"><span className="view-dot" /> 원근 뷰 <span className="viewport-separator">·</span> {items.length}개 오브젝트</div>
                {!selected && <div className="viewport-hint">도형을 선택해 편집해 보세요</div>}
              </div>
              <div className="bottom-bar">
                <span><span className="keyboard-key">클릭</span> 도형 선택</span>
                <span><span className="keyboard-key">1 / 2 / 3</span> 이동 · 회전 · 크기</span>
                <span><span className="keyboard-key">Ctrl+Z / Y</span> 실행 취소 · 다시 실행</span>
                <span><span className="keyboard-key">드래그</span> 축 조종</span>
                <span><span className="keyboard-key">빈 곳 드래그</span> 화면 회전</span>
                <span className="bottom-right"><Layers3 size={14} /> {items.length} 레이어</span>
              </div>
            </section>
          </>
        ) : (
          <section className="drawing-workspace">
            <aside className="draw-sidebar">
              <div className="panel-heading"><div><p className="eyebrow">YOUR CANVAS</p><h1>그림판</h1></div></div>
              <section className="side-section">
                <div className="section-title"><span>도구</span><span className="tiny-label">TOOLS</span></div>
                <div className="draw-tools">
                  <button className={tool === 'pen' ? 'draw-tool active' : 'draw-tool'} onClick={() => setTool('pen')}><Brush size={17} /> 펜</button>
                  <button className={tool === 'eraser' ? 'draw-tool active' : 'draw-tool'} onClick={() => setTool('eraser')}><Eraser size={17} /> 지우개</button>
                  <button className={tool === 'line' ? 'draw-tool active' : 'draw-tool'} onClick={() => setTool('line')}><Minus size={17} /> 직선</button>
                  <button className={tool === 'rectangle' ? 'draw-tool active' : 'draw-tool'} onClick={() => setTool('rectangle')}><Square size={16} /> 사각형</button>
                  <button className={tool === 'ellipse' ? 'draw-tool active' : 'draw-tool'} onClick={() => setTool('ellipse')}><Circle size={16} /> 원</button>
                  <button className={tool === 'fill' ? 'draw-tool active' : 'draw-tool'} onClick={() => setTool('fill')}><PaintBucket size={17} /> 채우기</button>
                  <button className={tool === 'text' ? 'draw-tool active' : 'draw-tool'} onClick={() => setTool('text')}><Type size={17} /> 텍스트</button>
                </div>
              </section>
              {tool === 'text' && (
                <section className="side-section">
                  <div className="section-title"><span>넣을 텍스트</span></div>
                  <input className="text-input" value={textValue} onChange={(event) => setTextValue(event.target.value)} aria-label="그림판에 넣을 텍스트" />
                  <p className="text-tool-hint">캔버스를 클릭하면 텍스트가 놓입니다.</p>
                </section>
              )}
              <section className="side-section">
                <div className="section-title"><span>색상</span><span className="tiny-label">COLOR</span></div>
                <div className="draw-palette">
                  {palette.map((swatch) => <button key={swatch} className={color === swatch ? 'color-swatch large chosen' : 'color-swatch large'} style={{ backgroundColor: swatch }} aria-label={`색상 ${swatch}`} onClick={() => setColor(swatch)} />)}
                  <label className="custom-color large-custom" title="사용자 지정 색상"><Plus size={15} /><input type="color" value={color} aria-label="사용자 지정 색상 선택" onChange={(event) => setColor(event.target.value)} /></label>
                </div>
              </section>
              <section className="side-section">
                <div className="section-title"><span>브러시 크기</span><span className="size-value">{brushSize}px</span></div>
                <input className="size-slider" type="range" min="1" max="40" value={brushSize} onChange={(event) => setBrushSize(Number(event.target.value))} aria-label="브러시 크기" />
                <div className="brush-preview"><span style={{ width: brushSize, height: brushSize, backgroundColor: tool === 'eraser' ? '#d9d9d9' : color }} /></div>
              </section>
              <section className="side-section">
                <div className="section-title"><span>편집</span><span className="tiny-label">EDIT</span></div>
                <div className="edit-actions">
                  <button className="edit-button" onClick={() => historyActions.current.undo()}><Undo2 size={15} /> 실행 취소</button>
                  <button className="edit-button" onClick={() => historyActions.current.redo()}><Redo2 size={15} /> 다시 실행</button>
                  <button className="edit-button clear" onClick={() => historyActions.current.clear()}><Trash2 size={15} /> 캔버스 비우기</button>
                </div>
              </section>
              <div className="sidebar-tip"><Sparkles size={15} /><span>마우스나 터치로<br />자유롭게 그려 보세요.</span></div>
            </aside>
            <div className="draw-main">
              <div className="editor-toolbar">
                <div className="breadcrumb"><span>내 작업실</span><span className="crumb-slash">/</span><strong>새로운 그림</strong><span className="draft-badge">캔버스</span></div>
                <div className="toolbar-group"><button className="tool-button" title="실행 취소" aria-label="실행 취소" onClick={() => historyActions.current.undo()}><Undo2 size={16} /></button><button className="tool-button" title="다시 실행" aria-label="다시 실행" onClick={() => historyActions.current.redo()}><Redo2 size={16} /></button></div>
              </div>
              <div className="canvas-stage">
                <div className="paper">
                  <DrawingCanvas
                    tool={tool}
                    color={color}
                    brushSize={brushSize}
                    textValue={textValue}
                    initialDrawing={drawingData}
                    loadRevision={drawingLoadRevision}
                    onCanvasChange={(data) => persistDrawing(data)}
                    canvasRef={canvasRef}
                    onHistoryChange={(undo, redo, clear) => { historyActions.current = { undo, redo, clear }; }}
                  />
                </div>
              </div>
              <div className="bottom-bar"><span><span className="keyboard-key">{tool === 'text' ? '클릭' : '드래그'}</span> {tool === 'text' ? '텍스트 배치' : '그리기'}</span><span><span className="keyboard-key">실행 취소</span> 이전 단계로</span><span className="bottom-right"><Circle size={12} /> {tool === 'pen' ? '펜' : tool === 'eraser' ? '지우개' : tool === 'line' ? '직선' : tool === 'rectangle' ? '사각형' : '텍스트'} · {tool === 'text' ? brushSize * 4 : brushSize}px</span></div>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
