import { LEDPlugin } from './types';

interface RotatingTextParams {
    content: string;
    intervalHours?: number;
    prefix?: string;
}

/**
 * Rotating Text plugin.
 * Shows one line from a pipe-separated list, changing every N hours
 * (default 1). The line is chosen from the current time bucket, so it is
 * deterministic across reloads and different on each rotation.
 */
export const RotatingTextPlugin: LEDPlugin<RotatingTextParams> = {
    id: 'rotatingtext',
    name: 'Rotating Text',
    description: 'Shows a different line from a list every hour (or chosen interval)',
    defaultInterval: 60000,
    configSchema: [
        {
            key: 'content',
            label: 'Lines (separate with |)',
            type: 'text',
            defaultValue: 'First line | Second line | Third line',
            required: true,
            placeholder: 'Fact one | Fact two | Fact three'
        },
        {
            key: 'intervalHours',
            label: 'Rotate Every (hours)',
            type: 'number',
            defaultValue: 1,
            min: 1,
            max: 168,
            step: 1
        },
        {
            key: 'prefix',
            label: 'Prefix (optional)',
            type: 'text',
            defaultValue: '',
            placeholder: 'e.g. DID YOU KNOW? '
        }
    ],
    fetch: async (params) => {
        const lines = (params.content || '')
            .split('|')
            .map((s) => s.trim())
            .filter(Boolean);
        if (lines.length === 0) return params.content || '';
        const hours = Math.max(1, Number(params.intervalHours) || 1);
        const bucket = Math.floor(Date.now() / (hours * 3600 * 1000));
        const line = lines[bucket % lines.length];
        return (params.prefix || '') + line;
    }
};
