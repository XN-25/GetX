import { getCurrentWindow } from '@tauri-apps/api/window';

export default function TitleBar() {
  const handleMinimize = async () => {
    await getCurrentWindow().minimize();
  };

  const handleToggleMaximize = async () => {
    await getCurrentWindow().toggleMaximize();
  };

  const handleClose = async () => {
    await getCurrentWindow().close();
  };

  return (
    <div
      data-tauri-drag-region
      className="flex items-center justify-between h-9 px-4 flex-shrink-0 select-none border-b border-overlay/[0.06]"
      style={{ background: 'rgb(var(--titlebar-bg))', contain: 'layout style paint' }}
    >
      {/* Left: branding */}
      <div
        data-tauri-drag-region
        className="flex items-center pointer-events-none"
      >
        <span className="text-xs font-semibold tracking-wide text-ink/75">
          GetX
        </span>
      </div>

      {/* Right: window controls */}
      <div
        className="group flex items-center gap-2"
        onMouseDown={e => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => void handleMinimize()}
          className="w-3.5 h-3.5 rounded-full bg-yellow-500 hover:bg-yellow-400 transition-colors focus:outline-none flex items-center justify-center text-[9px] font-bold leading-none text-canvas/70"
          aria-label="Minimize"
        >
          <span className="opacity-0 group-hover:opacity-100 transition-opacity">−</span>
        </button>
        <button
          type="button"
          onClick={() => void handleToggleMaximize()}
          className="w-3.5 h-3.5 rounded-full bg-green-500 hover:bg-green-400 transition-colors focus:outline-none flex items-center justify-center text-[9px] font-bold leading-none text-canvas/70"
          aria-label="Maximize"
        >
          <span className="opacity-0 group-hover:opacity-100 transition-opacity">+</span>
        </button>
        <button
          type="button"
          onClick={() => void handleClose()}
          className="w-3.5 h-3.5 rounded-full bg-dangerAccent hover:bg-dangerAccent/80 transition-colors focus:outline-none flex items-center justify-center text-[9px] font-bold leading-none text-canvas/70"
          aria-label="Close"
        >
          <span className="opacity-0 group-hover:opacity-100 transition-opacity">×</span>
        </button>
      </div>
    </div>
  );
}
