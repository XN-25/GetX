import type { AppCategory } from '../types/catalog';

export const ALL_CATEGORIES: (AppCategory | 'All')[] = [
  'All',
  'Browsers',
  'Windows Tweaks',
  'Media & Video',
  'Privacy',
  'Utilities',
  'AI & ML',
  'Other',
];

interface CategoryPillsProps {
  active: AppCategory | 'All';
  onChange: (c: AppCategory | 'All') => void;
}

export default function CategoryPills({ active, onChange }: CategoryPillsProps) {
  return (
    <div className="flex gap-2 flex-wrap">
      {ALL_CATEGORIES.map(cat => {
        const isActive = active === cat;
        return (
          <button
            key={cat}
            onClick={() => onChange(cat)}
            className={`
              px-3.5 py-1.5 rounded-full text-xs font-medium
              transition-all duration-150 border
              ${isActive
                ? 'bg-accent text-ink border-accent'
                : 'bg-overlay/5 text-ink/50 border-overlay/8 hover:bg-overlay/10 hover:text-ink/80'
              }
            `}
          >
            {cat}
          </button>
        );
      })}
    </div>
  );
}
