export interface RecentSchema {
  mode: string;
  fileId: string;
  diagramName: string;
  timestamp: number;
}

/** The versions of each schema, latest first: files with the same name are considered copies of one schema. */
export const groupByName = (entries: RecentSchema[]): RecentSchema[][] => {
  const groups = new Map<string, RecentSchema[]>();
  [...entries].sort((a, b) => b.timestamp - a.timestamp).forEach((entry) => {
    const name = entry.diagramName.trim().toLowerCase();
    groups.set(name, [...(groups.get(name) ?? []), entry]);
  });
  return [...groups.values()];
};
