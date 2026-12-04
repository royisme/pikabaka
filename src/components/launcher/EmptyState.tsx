import React from 'react';
import { Video, SearchX } from 'lucide-react';
import { motion } from 'framer-motion';

interface EmptyStateProps {
    type: 'empty' | 'no-results';
    onStartMeeting?: () => void;
}

const EmptyState: React.FC<EmptyStateProps> = ({ type, onStartMeeting }) => {
    const isInitialEmpty = type === 'empty';
    const Icon = isInitialEmpty ? Video : SearchX;

    return (
        <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className={`flex flex-col items-center justify-center text-center ${isInitialEmpty ? 'py-16' : 'py-10'}`}
        >
            <Icon size={isInitialEmpty ? 36 : 26} strokeWidth={1.7} className={`text-text-tertiary ${isInitialEmpty ? 'mb-4' : 'mb-3'}`} />
            <h3 className="font-sans text-base font-semibold text-text-primary">
                {isInitialEmpty ? 'Start your first meeting' : 'No meetings match your search'}
            </h3>
            <p className="mt-1.5 max-w-md text-sm leading-relaxed text-text-secondary">
                {isInitialEmpty
                    ? 'When you finish a meeting, Pika will save summaries, transcripts, and recordings here.'
                    : 'Try a different keyword or widen the time range.'}
            </p>
            {isInitialEmpty && onStartMeeting && (
                <button
                    type="button"
                    onClick={onStartMeeting}
                    className="mt-5 rounded-lg bg-primary px-4 py-1.5 text-xs font-semibold text-on-primary transition-colors hover:bg-primary/90"
                >
                    Start your first meeting
                </button>
            )}
        </motion.div>
    );
};

export default EmptyState;
