import { withPluginErrorHandling } from '@/lib/pluginHelpers';
import { LEDPlugin } from './types';

interface HolidayParams {
    countryCode: string; // e.g. 'US'
}

interface Holiday {
    date: string; // YYYY-MM-DD (local calendar date from Nager.Date)
    name: string;
}

interface HolidayCacheEntry {
    fetchedAt: number;
    holidays: Holiday[];
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const STORAGE_PREFIX = 'dotmatrix:holidays:';

const memoryCache = new Map<string, HolidayCacheEntry>();
const inflight = new Map<string, Promise<Holiday[]>>();

/**
 * Parse a YYYY-MM-DD date as LOCAL midnight.
 * new Date('2026-12-25') is parsed as UTC midnight, which in negative
 * UTC offsets lands on Dec 24 evening and shifts every countdown by a day.
 */
function parseLocalDate(dateStr: string): Date | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function readCache(countryCode: string): HolidayCacheEntry | null {
    const key = countryCode.toUpperCase();
    const mem = memoryCache.get(key);
    if (mem) return mem;
    try {
        const raw = localStorage.getItem(STORAGE_PREFIX + key);
        if (raw) {
            const parsed = JSON.parse(raw) as HolidayCacheEntry;
            if (parsed && Array.isArray(parsed.holidays)) {
                memoryCache.set(key, parsed);
                return parsed;
            }
        }
    } catch {
        // ignore storage errors
    }
    return null;
}

function writeCache(countryCode: string, entry: HolidayCacheEntry) {
    const key = countryCode.toUpperCase();
    memoryCache.set(key, entry);
    try {
        localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(entry));
    } catch {
        // ignore storage errors
    }
}

async function fetchYear(year: number, countryCode: string): Promise<Holiday[]> {
    const res = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/${countryCode}`);
    if (!res.ok) throw new Error('Failed to fetch holidays');
    const data = await res.json();
    if (!Array.isArray(data)) return [];
    return data
        .filter((h: any) => h && typeof h.date === 'string' && typeof h.name === 'string')
        .map((h: any) => ({ date: h.date, name: h.name }));
}

async function loadHolidays(countryCode: string): Promise<Holiday[]> {
    const key = countryCode.toUpperCase();
    const cached = readCache(key);
    const now = Date.now();
    if (cached && now - cached.fetchedAt < CACHE_TTL_MS && cached.holidays.length > 0) {
        return cached.holidays;
    }

    const running = inflight.get(key);
    if (running) return running;

    const promise = (async () => {
        const year = new Date().getFullYear();
        const [thisYear, nextYear] = await Promise.all([
            fetchYear(year, key).catch(() => [] as Holiday[]),
            fetchYear(year + 1, key).catch(() => [] as Holiday[]),
        ]);
        const holidays = [...thisYear, ...nextYear];
        if (holidays.length === 0) {
            // Network failed - fall back to stale cache if we have one
            if (cached && cached.holidays.length > 0) return cached.holidays;
            throw new Error('Failed to fetch holidays');
        }
        writeCache(key, { fetchedAt: Date.now(), holidays });
        return holidays;
    })();

    inflight.set(key, promise);
    try {
        return await promise;
    } finally {
        inflight.delete(key);
    }
}

function formatDuration(ms: number): string {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
    if (minutes > 0) return `${minutes}m ${seconds}s`;
    return `${seconds}s`;
}

export const HolidaysPlugin: LEDPlugin<HolidayParams> = {
    id: 'holidays',
    name: 'Public Holidays',
    description: 'Upcoming public holidays with live countdown',
    defaultInterval: 1000, // recompute every second for the final-day countdown (API list is cached for 24h)

    fetch: async (params) => withPluginErrorHandling(
        'holidays',
        async () => {
            const countryCode = params?.countryCode || 'US';
            const holidays = await loadHolidays(countryCode);

            const now = new Date();
            const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

            const upcoming = holidays
                .map((h) => ({ ...h, localDate: parseLocalDate(h.date) }))
                .filter((h): h is Holiday & { localDate: Date } => !!h.localDate && h.localDate.getTime() >= today.getTime())
                .sort((a, b) => a.localDate.getTime() - b.localDate.getTime());

            if (upcoming.length === 0) return 'No more holidays this year!';

            const next = upcoming[0];
            const daysUntil = Math.round((next.localDate.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));

            // Today is the holiday itself
            if (daysUntil === 0) {
                return next.name.toLowerCase().includes('christmas')
                    ? 'Merry Christmas!'
                    : `${next.name} is today!`;
            }

            // Less than 24 hours to go: show a live countdown timer
            const msUntil = next.localDate.getTime() - now.getTime();
            if (msUntil < 24 * 60 * 60 * 1000) {
                return `${next.name} in ${formatDuration(msUntil)}`;
            }

            const dayText = daysUntil === 1 ? 'day' : 'days';
            return `${daysUntil} ${dayText} until ${next.name}`;
        },
        'Holiday Error'
    )
};
