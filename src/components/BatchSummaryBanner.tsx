import { AlertTriangle, CheckCircle2, MinusCircle, X } from 'lucide-react';
import { useInstallStore } from '../store/installStore';

/**
 * Dismissible, non-blocking progress/summary banner for batch update and
 * batch uninstall runs. Shows live progress while running and the final
 * succeeded/failed/skipped summary afterwards; the summary stays until the
 * user dismisses it (or a new batch replaces it).
 */
export default function BatchSummaryBanner() {
  const batchSummary = useInstallStore(s => s.batchSummary);
  const dismissBatchSummary = useInstallStore(s => s.dismissBatchSummary);

  if (!batchSummary) return null;

  const running = batchSummary.running;
  const pct =
    batchSummary.total > 0
      ? Math.round((batchSummary.completed / batchSummary.total) * 100)
      : 100;
  const verb = batchSummary.kind === 'uninstall' ? 'Uninstalling' : 'Updating';

  return (
    <div
      className="flex flex-col gap-2 px-4 py-3 rounded-2xl bg-surface border border-overlay/[0.1] mb-4"
      role="status"
    >
      <div className="flex items-center gap-3">
        {running ? (
          <span className="w-4 h-4 border-2 border-overlay/15 border-t-accent rounded-full animate-spin-cw flex-shrink-0" />
        ) : batchSummary.failed.length > 0 ? (
          <AlertTriangle size={16} className="text-warning flex-shrink-0" />
        ) : (
          <CheckCircle2 size={16} className="text-success flex-shrink-0" />
        )}

        <p className="text-xs text-ink/80 flex-1 min-w-0 truncate">
          {running ? (
            <>
              <span className="font-semibold">
                {verb} {batchSummary.completed + 1} of {batchSummary.total}
                {batchSummary.currentName ? `: ${batchSummary.currentName}` : '…'}
              </span>
            </>
          ) : (
            <span className="font-semibold">
              Batch finished:{' '}
              <span className="text-success">{batchSummary.succeeded.length} succeeded</span>
              {batchSummary.failed.length > 0 && (
                <>, <span className="text-warning">{batchSummary.failed.length} failed</span></>
              )}
              {batchSummary.skipped.length > 0 && (
                <>, {batchSummary.skipped.length} skipped</>
              )}
            </span>
          )}
        </p>

        <button
          onClick={dismissBatchSummary}
          disabled={running}
          title="Dismiss"
          aria-label="Dismiss batch summary"
          className="h-6 w-6 rounded-full inline-flex items-center justify-center text-ink/40 hover:text-ink hover:bg-overlay/[0.08] flex-shrink-0 transition-colors"
        >
          <X size={13} strokeWidth={2} />
        </button>
      </div>

      {running && (
        <div className="h-1.5 rounded-full bg-overlay/[0.08] overflow-hidden">
          <div
            className="h-full rounded-full bg-accent transition-all duration-300"
            style={{ width: `${Math.max(pct, 4)}%` }}
          />
        </div>
      )}

      {!running && (batchSummary.failed.length > 0 || batchSummary.skipped.length > 0) && (
        <div className="flex flex-col gap-1 pl-7">
          {batchSummary.failed.map(item => (
            <p key={item.appId} className="text-[11px] text-ink/55 truncate">
              <MinusCircle size={10} className="inline text-warning mr-1 -mt-0.5" />
              <span className="font-medium text-ink/75">{item.name}</span>
              {item.error ? ` — ${item.error}` : ''}
            </p>
          ))}
          {batchSummary.skipped.length > 0 && (
            <p className="text-[11px] text-ink/45 truncate">
              Skipped: {batchSummary.skipped.map(i => i.name).join(', ')}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
