import React from 'react';
import { Search } from 'lucide-react';

export type TimeFilter = 'all' | 'today' | 'week' | 'month';

const FILTERS: Array<{ value: TimeFilter; label: string }> = [
    { value: 'all', label: 'All' },
    { value: 'today', label: 'Today' },
    { value: 'week', label: 'This Week' },
    { value: 'month', label: 'This Month' },
];

interface SearchToolbarProps {
    query: string;
    onQueryChange: (query: string) => void;
    className?: string;
}

// The list's own filter: the top search pill answers through the assistant and does not narrow the rows.
const SearchToolbar: React.FC<SearchToolbarProps> = ({ query, onQueryChange, className = '' }) => {
    return (
        <label className={`relative flex items-center ${className}`}>
            <Search size={14} className="pointer-events-none absolute left-3 text-text-tertiary" />
            <input
                type="search"
                value={query}
                onChange={(event) => onQueryChange(event.target.value)}
                placeholder="Search meetings..."
                aria-label="Search meetings"
                className="h-8 w-full rounded-lg border border-border-subtle bg-bg-input py-1 pl-8 pr-3 font-sans text-[13px] text-text-primary placeholder:text-text-tertiary focus:border-accent-primary/50 focus:outline-none focus:ring-2 focus:ring-accent-primary/20"
            />
        </label>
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

export default SearchToolbar;
