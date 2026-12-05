import { Search, Sparkles, X } from 'lucide-react';

interface SearchBarProps {
  value: string;
  onChange: (v: string) => void;
  onAiFind?: () => void;
  aiLoading?: boolean;
}

export default function SearchBar({
  value,
  onChange,
  onAiFind,
  aiLoading = false,
}: SearchBarProps) {
  return (
    <div className="flex items-center gap-2">
      <div className="relative flex-1">
        <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink/30 pointer-events-none">
          <Search size={15} strokeWidth={1.75} />
        </div>
        <input
          type="text"
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder="Search apps or describe what you need…"
          className="
            w-full h-10 pl-9 pr-9 rounded-xl text-sm
            bg-overlay/5 border border-overlay/8
            text-ink placeholder-overlay/30
            focus:outline-none focus:border-accent/50 focus:bg-overlay/8
            transition-all duration-150
          "
        />
        {value && (
          <button
            onClick={() => onChange('')}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-ink/30 hover:text-ink/60 transition-colors"
            aria-label="Clear search"
          >
            <X size={14} strokeWidth={1.75} />
          </button>
        )}
      </div>

      {onAiFind && value.trim().length > 0 && (
        <button
          type="button"
          onClick={onAiFind}
          disabled={aiLoading}
          title="Ask AI to find matching Windows apps"
          className="
            inline-flex items-center gap-1.5 h-10 px-4 rounded-xl text-xs font-semibold flex-shrink-0
            bg-ai/20 text-ai-ink-strong border border-ai-line/40
            hover:bg-ai/30 hover:border-ai-line disabled:opacity-40 transition-all duration-150
          "
        >
          <Sparkles size={13} className={aiLoading ? 'animate-spin-cw' : ''} />
          {aiLoading ? 'Finding…' : 'Ask AI'}
        </button>
      )}
    </div>
  );
}
