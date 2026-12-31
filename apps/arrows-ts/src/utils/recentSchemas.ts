export interface RecentSchema {
  mode: string;
  fileId: string;
  diagramName: string;
  timestamp: number;
}

/** The versions of each schema, latest first: files with the same name in the same place are considered copies. */
export const groupByName = (entries: RecentSchema[]): RecentSchema[][] => {
  const groups = new Map<string, RecentSchema[]>();
  [...entries].sort((a, b) => b.timestamp - a.timestamp).forEach((entry) => {
    const { mode, fileId, diagramName } = entry;
    // The account keeps no copies: each schema there is a different one
    const key = mode === 'ACCOUNT' ? `${mode} ${fileId}` : `${mode} ${diagramName.trim().toLowerCase()}`;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  });
  return [...groups.values()];
};
