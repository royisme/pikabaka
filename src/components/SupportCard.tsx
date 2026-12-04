import React, { useState } from 'react';
import { Heart, ExternalLink } from 'lucide-react';
import { motion } from 'framer-motion';

const BMC_URL = 'https://buymeacoffee.com/royisme';

export const SupportCard: React.FC = () => {
    const [isHovered, setIsHovered] = useState(false);

    const handleOpenLink = (e: React.MouseEvent<HTMLAnchorElement | HTMLButtonElement>, url: string) => {
        e.preventDefault();
        if (window.electronAPI?.openExternal) {
            window.electronAPI.openExternal(url);
        } else {
            window.open(url, '_blank');
        }
    };

    return (
        <div
            className="group relative rounded-xl overflow-hidden"
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
        >
            {/* Subtle warm glow on hover */}
            <motion.div
                className="absolute inset-0 rounded-xl pointer-events-none"
                animate={{
                    boxShadow: isHovered
                        ? 'inset 0 0 0 1px rgba(244,114,100,0.15), 0 8px 32px -8px rgba(244,114,100,0.08)'
                        : 'inset 0 0 0 1px var(--border-subtle), 0 0 0 0px transparent'
                }}
                transition={{ type: 'spring', stiffness: 200, damping: 30 }}
            />

            <div className="relative bg-bg-item-surface p-6 flex items-start gap-5">
                {/* Heart icon with subtle breathing animation */}
                <div className="relative mt-0.5">
                    <motion.div
                        className="w-10 h-10 rounded-xl flex items-center justify-center"
                        style={{ background: 'rgba(244,114,100,0.08)' }}
                        animate={{
                            scale: isHovered ? 1.05 : 1,
                        }}
                        transition={{ type: 'spring', stiffness: 300, damping: 20 }}
                    >
                        <Heart
                            size={18}
                            className="text-[#f47264]"
                            fill={isHovered ? 'currentColor' : 'none'}
                            strokeWidth={1.8}
                        />
                    </motion.div>
                </div>

                <div className="flex-1 min-w-0">
                    <h5 className="text-[13px] font-semibold text-text-primary leading-tight">
                        Support this project
                    </h5>
                    <p className="text-xs text-text-tertiary mt-1.5 leading-relaxed max-w-[40ch]">
                        Pika is built and maintained independently. If it helps your workflow, a coffee goes a long way.
                    </p>

                    <motion.button
                        onClick={(e) => handleOpenLink(e, BMC_URL)}
                        className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors bg-text-primary text-bg-main"
                        whileHover={{ y: -1 }}
                        whileTap={{ scale: 0.97 }}
                        transition={{ type: 'spring', stiffness: 400, damping: 25 }}
                    >
                        Buy Me a Coffee
                        <ExternalLink size={11} className="opacity-50" />
                    </motion.button>
                </div>
            </div>
        </div>
    );
};
