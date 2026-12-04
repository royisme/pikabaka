import ModelUsesSettings from './ModelUsesSettings';
import WorkspaceSettings from './WorkspaceSettings';
import ProactiveHelpSettings from './ProactiveHelpSettings';
import { SettingsSection } from './controls';

export const AIProvidersSettings = ({ onOpenProviders }: { onOpenProviders: () => void }) => (
    <div className="space-y-5 animated fadeIn pb-10">
        <p className="text-xs text-text-secondary">
            Services and keys are in <button type="button" onClick={onOpenProviders} className="text-primary hover:underline">Connections</button>.
        </p>
        <SettingsSection title="Where models are used">
            <ModelUsesSettings job="chat" />
            <ModelUsesSettings job="summary" />
            <ModelUsesSettings job="agent" />
            <ModelUsesSettings job="card" />
        </SettingsSection>
        <WorkspaceSettings />
        <p className="text-xs text-text-secondary">The search index is under Knowledge.</p>
        <ProactiveHelpSettings onOpenProviders={onOpenProviders} />
    </div>
);
