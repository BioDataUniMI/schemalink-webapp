import { BasicType, EnumType, RegexType } from '@neo4j-arrows/model';
import { getCachedEnumRegistry, getCachedRegexRegistry } from './registryService';
import { LinkMLClass, patternToRegexType } from './types';

const patternToRange = (pattern: string): string | undefined =>
  Object.entries(getCachedRegexRegistry() ?? {}).find(
    ([, { expression }]) => expression === pattern
  )?.[0] ?? (patternToRegexType as Record<string, string>)[pattern];

const isKnownType = (range: string) =>
  ([
    ...Object.values(BasicType),
    ...Object.values(EnumType),
    ...Object.values(RegexType),
    // Types added by users exist only in the server registries.
    ...Object.keys(getCachedEnumRegistry() ?? {}),
    ...Object.keys(getCachedRegexRegistry() ?? {}),
  ] as string[]).includes(range);

/** Resolve the type of an imported attribute. Unknown types become strings. */
export const importRange = (
  { range, pattern }: { range?: string; pattern?: string },
  classes: Record<string, LinkMLClass>,
  enumNameToEnumType: Record<string, EnumType>
): string => {
  if (range && range in classes) return range;
  if (range && range in enumNameToEnumType) return enumNameToEnumType[range];
  // Regex types are exported as a pattern on a plain string.
  if (pattern && (!range || range === BasicType.STRING)) {
    return patternToRange(pattern) ?? BasicType.STRING;
  }
  return range && isKnownType(range) ? range : BasicType.STRING;
};
