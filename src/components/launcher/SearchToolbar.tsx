import React from 'react';

export type TimeFilter = 'all' | 'today' | 'week' | 'month';

const FILTERS: Array<{ value: TimeFilter; label: string }> = [
    { value: 'all', label: 'All' },
    { value: 'today', label: 'Today' },
    { value: 'week', label: 'This Week' },
    { value: 'month', label: 'This Month' },
];

// The one quiet line above the list while the top search field filters it.
export const ResultsLine: React.FC<{ query: string; onClear: () => void }> = ({ query, onClear }) => {
    const text = query.trim();
    if (!text) return null;
    return (
        <div className="mt-2 flex items-center gap-3 text-[13px] text-text-tertiary">
            <span className="min-w-0 truncate">{`Results for "${text}"`}</span>
            <button type="button" onClick={onClear} className="shrink-0 text-text-secondary transition-colors hover:text-text-primary">
                Clear
            </button>
        </div>
    );
};

export const TimeFilters: React.FC<{ filter: TimeFilter; onFilterChange: (filter: TimeFilter) => void; className?: string }> = ({ filter, onFilterChange, className = '' }) => (
    <div className={`flex items-center gap-4 ${className}`} role="group" aria-label="Meeting time range filters">
        {FILTERS.map((item) => {
            const selected = filter === item.value;
            return (
                <button
                    key={item.value}
                    type="button"
                    onClick={() => onFilterChange(item.value)}
                    aria-pressed={selected}
                    className={`text-[13px] transition-colors ${selected ? 'font-semibold text-primary' : 'text-text-tertiary hover:text-text-primary'}`}
                >
                    {item.label}
                </button>
            );
        })}
    </div>
);
