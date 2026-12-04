import { useQuery } from '@tanstack/react-query';
import ConnectionsSettings from './ConnectionsSettings';
import SpeechProvidersSettings from './SpeechProvidersSettings';
import DecisionServiceSettings from './DecisionServiceSettings';
import { blockClass } from './buttonStyles';
import { SettingsSection, StatusWord } from './controls';

const ProviderSetupSettings = ({ onOpenModels }: { onOpenModels: () => void }) => {
    const { data: credentials } = useQuery({ queryKey: ['speech-credentials'], queryFn: () => window.electronAPI.getStoredCredentials() });
    const storage = credentials?.storage;
    return <div className="space-y-5 animated fadeIn pb-10">
        <SettingsSection title="Connections">
            <div className={blockClass}>
                <p className="text-xs text-text-secondary">
                    The services Pika connects to. Which model does which job is set under <button type="button" onClick={onOpenModels} className="text-primary hover:underline">Models</button>.
                </p>
                {storage && storage.mode !== 'encrypted' && <p role="status" className="text-xs text-text-primary break-words [overflow-wrap:anywhere]">
                    {storage.mode === 'locked' ? <><StatusWord status="Not working" /> Stored credentials are locked.</> : <span className="text-state-warning-strong">Keys are stored in a plain local file.</span>} {storage.reason}
                </p>}
            </div>
        </SettingsSection>
        <ConnectionsSettings />
        <SpeechProvidersSettings />
        <DecisionServiceSettings />
    </div>;
};

export default ProviderSetupSettings;
