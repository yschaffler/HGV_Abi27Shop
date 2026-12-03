import { DANCE_GENDER_LABEL, type DanceGenderValue } from '@/lib/validation/dance';

type Entry = { id: string; name: string; gender: DanceGenderValue | null };

const GROUPS: Array<{ key: DanceGenderValue | null; label: string }> = [
  { key: 'GIRL', label: 'Mädchen' },
  { key: 'BOY', label: 'Jungen' },
  { key: 'OTHER', label: DANCE_GENDER_LABEL.OTHER },
  { key: null, label: 'Ohne Angabe' },
];

/** Liste "noch ohne Partner", nach Mädchen und Jungen getrennt. Die Namen kommen vom Server. */
export function DancePartnerList({ entries }: { entries: Entry[] }) {
  if (entries.length === 0) return <p className="text-muted-foreground text-sm">Gerade ist niemand sonst frei.</p>;

  const groups = GROUPS.map((group) => ({ ...group, items: entries.filter((entry) => entry.gender === group.key) })).filter(
    (group, index) => index < 2 || group.items.length > 0,
  );

  return (
    <div className="grid gap-5 sm:grid-cols-2">
      {groups.map((group) => (
        <div key={group.label}>
          <p className="text-muted-foreground mb-2 text-xs font-semibold tracking-[0.14em] uppercase">
            {group.label} · {group.items.length}
          </p>
          {group.items.length > 0 ? (
            <ul className="space-y-1 text-sm">
              {group.items.map((entry) => (
                <li key={entry.id}>{entry.name}</li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">—</p>
          )}
        </div>
      ))}
    </div>
  );
}
