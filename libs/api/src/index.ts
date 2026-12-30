/// <reference types="vite/client" />
import { Node, Ontology, Relationship } from '@neo4j-arrows/model';

const useOpenModels = import.meta.env.VITE_GENERATION_PROVIDER !== 'openai';

// Separate routes prevent older servers from silently using OpenAI.
const providerUrl = (url: string): string => {
  if (!useOpenModels) return url;
  const endpoint = new URL(url, window.location.origin);
  if (!/\/openai\/(ask|generate|pubmed-keywords|check-questions|monitor|review)\/?$/.test(endpoint.pathname)) {
    throw new Error('Unsupported generation endpoint');
  }
  endpoint.pathname = endpoint.pathname.replace('/openai/', '/open/');
  return endpoint.href;
};

export interface SchemaSummary {
  title: string;
  entities: { name: string; description: string }[];
  relations: { subject: string; predicate: string; object: string }[];
}

export const suggestPubmedKeywords = async (
  summary: SchemaSummary,
  exclude: string[],
  url: string,
  source: 'pubmed' | 'crossref' | 'arxiv' = 'pubmed'
): Promise<string[]> => {
  const response = await fetch(providerUrl(url), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...summary, exclude, source }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !Array.isArray(data.keywords)) {
    throw new Error(data.error || `Request failed with status ${response.status}`);
  }
  return data.keywords;
};

export interface QuestionAnswer {
  question: string;
  covered: boolean;
  // Classes and relationships of the schema
  uses: string[];
  missing: string;
}

/** Which of the questions a graph with this LinkML schema could answer. */
export const checkQuestions = async (
  questions: string[],
  fullSchema: string,
  url: string
): Promise<QuestionAnswer[]> => {
  const response = await fetch(providerUrl(url), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ questions, full_schema: fullSchema }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !Array.isArray(data.answers)) {
    throw new Error(typeof data.error === 'string' ? data.error : `Request failed with status ${response.status}`);
  }
  return data.answers;
};

interface MonitoredEntry {
  id: string;
  description: string;
  ontologies: string[];
  attributes: { name: string; range: string; description: string }[];
  // What each ontology is about, by identifier
  ontology_names?: Record<string, string>;
  examples?: string[];
}

export interface MonitoredClass extends MonitoredEntry {
  name: string;
  parents: string[];
}

export interface MonitoredRelationship extends MonitoredEntry {
  subject: string;
  predicate: string;
  object: string;
  cardinality?: string;
}

/** Texts about the schema as a whole. */
export type SchemaPart = 'name' | 'description' | 'entity_guidelines' | 'relation_guidelines';

export interface MonitorSummary {
  classes: MonitoredClass[];
  relationships: MonitoredRelationship[];
  schema_texts: Partial<Record<SchemaPart, string>>;
}

export interface MonitorProblem {
  kind: 'class' | 'relationship' | 'schema';
  // For the schema, a SchemaPart
  id: string;
  // A note is only a hint
  status: 'yellow' | 'red' | 'note';
  issue: string;
  reason: string;
  // Name of the intelligent operation that can solve it
  operation: string;
  // All of them, the best one first
  operations?: string[];
  // Ids of the other entries that it involves
  related?: string[];
  // The ontologies, examples or attributes that it is about
  values?: string[];
}

export interface CheckTargets {
  classes: string[];
  relationships: string[];
  schema?: SchemaPart[];
}

const findProblems = async (
  username: string,
  summary: MonitorSummary,
  { classes, relationships, schema = [] }: CheckTargets,
  options: { meaning?: boolean; structure?: boolean },
  url: string,
  signal?: AbortSignal
): Promise<MonitorProblem[]> => {
  const response = await fetch(providerUrl(url), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username, ...summary, ...options, class_targets: classes, relationship_targets: relationships, schema_targets: schema,
    }),
    signal,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !Array.isArray(data.problems)) {
    throw new Error(typeof data.error === 'string' ? data.error : `The check failed with status ${response.status}.`);
  }
  return data.problems;
};

/** The evident errors that a small model finds in these entries or, with meaning, how what they mean fits the rest of the schema. */
export const monitorSchema = (
  username: string, summary: MonitorSummary, targets: CheckTargets, meaning: boolean, url: string, signal: AbortSignal
) => findProblems(username, summary, targets, { meaning }, url, signal);

/** The concerns of the main model about what these entries mean. */
export const reviewSchema = (username: string, summary: MonitorSummary, targets: CheckTargets, url: string) =>
  findProblems(username, summary, targets, {}, url);

/** How the schema could be organized better: new superclasses and relationships of other classes. Without targets, all of it. */
export const reviewStructure = (username: string, summary: MonitorSummary, targets: CheckTargets, url: string) =>
  findProblems(username, summary, targets, { structure: true }, url);

export interface ServerLoad {
  // idle: no model is in memory, so the first answer has to wait for it
  state: 'free' | 'busy' | 'overloaded' | 'idle' | 'unavailable';
  // From 0 to 100
  load: number | null;
  // How many times longer than usual an answer takes
  slowdown: number | null;
}

/** How busy the server of the open models is. Undefined if the answers come from another provider. */
export const serverLoad = async (username: string, url: string | undefined): Promise<ServerLoad | undefined> => {
  if (!useOpenModels || !url) return undefined;
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
  });
  if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
  return response.json();
};

export const generate = async (
  prompt: string,
  url: string,
  operation: string,
  classesNames: Node[],
  associationsNames: string[],
  fullSchema: any,
  // Quiet: the error has the message, instead of an alert
  { signal, quiet = false }: { signal?: AbortSignal; quiet?: boolean } = {}
): Promise<string> => {
  const body = JSON.stringify({
    prompt,
    operation,
    classes_names: classesNames,
    associations_names: associationsNames,
    full_schema: fullSchema,
  });

  const response = await fetch(providerUrl(url), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body,
    signal,
  });
  // const response = await fetch(url, {
  //   body: prompt,
  //   method: 'POST',
  // });

  if (!response.ok && quiet) {
    const { error } = await response.json().catch(() => ({ error: undefined }));
    throw new Error(typeof error === 'string' ? error : `Request failed with status ${response.status}`);
  }
  if (!response.ok) {
    if (response.status === 409) {
      alert("OpenAI rate or fund limit exceeded. An email will be sent to the admin.");
    } else {
      const errorData = await response.json().catch(() => ({}));
      const errorMessage = errorData?.error || (response.status === 404
        ? "Generation endpoint unavailable. Check your API configuration."
        : "An error occurred while generating the response.");
      alert(errorMessage);
    }
    throw new Error(`Request failed with status ${response.status}`);
  }
  
  return await response.text();
};

export const edit = async (
  linkmlSchema: string,
  linkmlSelection: string | null,
  prompt: string,
  url: string,
  operation: string,
  classesNames: Node[],
  associationsNames: string[]
): Promise<string> => {
  const fullPrompt = `
Given this LinkML schema\n\n
${linkmlSchema}\n\n
${
  linkmlSelection
    ? `Given this selection of classes in that schema\n\n${linkmlSelection}\n\n`
    : ''
}
Perform this operation\n\n
${prompt}\n\n
Return an updated version of the full LinkML schema`;

  return generate(fullPrompt, url, operation, classesNames, associationsNames, linkmlSchema);
};

interface ValidationIssue {
  message: string;
}

interface ValidateLinkmlResponse {
  validationIssues: ValidationIssue[];
  error: string;
}

export const validateLinkml = async (
  linkml: string,
  url: string
): Promise<ValidateLinkmlResponse> => {
  return fetch(url, {
    body: linkml,
    method: 'POST',
  })
    .then((response) =>
      response.status === 200
        ? response.json().then((data) => {
            return { validationIssues: data, error: '' };
          })
        : {
            validationIssues: [],
            error: `The server returned status ${response.status}`,
          }
    )
    .catch((e) => {
      return { validationIssues: [], error: e.message };
    });
};

export const genPydantic = async (
  linkml: string,
  url: string
): Promise<Blob> => {
  return fetch(url, {
    body: linkml,
    method: 'POST',
  }).then((response) => response.blob());
};

interface TranslateLinkMLOOResponse {
  ontologies?: Ontology[];
  nodes: Array<{
    id: string;
    caption: string;
    style?: Record<string, string>;
    properties: Record<string, any>;
    description?: string;
    position: { x: number; y: number };
    entityType: string;
    ontologies?: any[];
    examples?: string[];
  }>;
  relationships: Array<{
    id: string;
    type: string;
    fromId: string;
    toId: string;
    relationshipType: string;
    entityType: string;
    style?: Record<string, string>;
    properties?: Record<string, any>;
    source_minimum_cardinality?: number;
    source_maximum_cardinality?: number | string;
    target_minimum_cardinality?: number;
    target_maximum_cardinality?: number | string;
    description?: string;
    navigation?: string;
    ontologies?: any[];
    examples?: Array<{ value: string }>;
  }>;
  style?: Record<string, any>;
  description?: string;
  license?: string;
}

export interface ExportLinkMLOOResponse {
  yaml_schema: string;
}

export const exportLinkMLOO = async (
  graphJson: Record<string, any>,
  url?: string,
  signal?: AbortSignal,
  timeoutMs: number = 30000
): Promise<string> => {
  const endpoint = url || import.meta.env['VITE_EXPORT_LINKML_OO_ENDPOINT'];
  
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), timeoutMs);
  
  const combinedSignal = signal 
    ? (() => {
        const combined = new AbortController();
        signal.addEventListener('abort', () => combined.abort());
        timeoutController.signal.addEventListener('abort', () => combined.abort());
        return combined.signal;
      })()
    : timeoutController.signal;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        graph_json: graphJson,
      }),
      signal: combinedSignal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const errorMessage = errorData?.detail || `Request failed with status ${response.status}`;
      throw new Error(errorMessage);
    }

    const result = await response.json();
    return result.yaml_content;
  } catch (error: any) {
    clearTimeout(timeoutId);
    
    if (error.name === 'AbortError' || timeoutController.signal.aborted) {
      if (signal?.aborted) {
        throw new Error('Request was cancelled.');
      } else {
        throw new Error(`Request timed out after ${timeoutMs / 1000} seconds.`);
      }
    }
    
    if (error.message?.includes('Failed to fetch') || error.message?.includes('NetworkError')) {
      throw new Error('Network error: Unable to connect to the server.');
    }
    
    throw error;
  }
};

interface TranslatePgSchemaResponse {
  nodes: Array<{
    id: string;
    caption: string;
    style?: Record<string, string>;
    properties: Record<string, any>;
    description?: string;
    position: { x: number; y: number };
    entityType: string;
    abstract?: boolean;
    original_type_name?: string;
    note?: string;
    open?: { class?: boolean; properties?: boolean };
    constraints?: any[];
  }>;
  relationships: Array<{
    id: string;
    type: string;
    fromId: string;
    toId: string;
    relationshipType: string;
    entityType: string;
    style?: Record<string, string>;
    properties?: Record<string, any>;
    source_minimum_cardinality?: number;
    source_maximum_cardinality?: number | string;
    target_minimum_cardinality?: number;
    target_maximum_cardinality?: number | string;
    description?: string;
    navigation?: string;
    required?: boolean;
    constraints?: any[];
  }>;
  style?: Record<string, any>;
  description?: string;
  graphTypeMode?: 'Strict' | 'Loose';
}

export const translatePgSchema = async (
  pgschemaContent: string,
  url?: string,
  signal?: AbortSignal,
  timeoutMs = 30000
): Promise<TranslatePgSchemaResponse> => {
  const endpoint = url || import.meta.env['VITE_PGSCHEMA_TRANSLATE_ENDPOINT'];

  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), timeoutMs);

  const combinedSignal = signal
    ? (() => {
        const combined = new AbortController();
        signal.addEventListener('abort', () => combined.abort());
        timeoutController.signal.addEventListener('abort', () => combined.abort());
        return combined.signal;
      })()
    : timeoutController.signal;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        pgschema_content: pgschemaContent,
      }),
      signal: combinedSignal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      let errorMessage = errorData?.detail || `Request failed with status ${response.status}`;

      if (response.status === 400) {
        errorMessage = `Invalid PG-Schema: ${errorData?.detail || 'Please check your PG-Schema syntax.'}`;
      } else if (response.status === 500) {
        errorMessage = `Server error: ${errorData?.detail || 'The server encountered an error processing your schema.'}`;
      } else if (response.status === 503) {
        errorMessage = 'Service temporarily unavailable. Please try again later.';
      } else if (response.status === 0 || response.status === 408) {
        errorMessage = 'Request timed out. The server took too long to respond.';
      }

      throw new Error(errorMessage);
    }

    return response.json();
  } catch (error: any) {
    clearTimeout(timeoutId);

    if (error.name === 'AbortError' || timeoutController.signal.aborted) {
      if (signal?.aborted) {
        throw new Error('Request was cancelled.');
      } else {
        throw new Error(`Request timed out after ${timeoutMs / 1000} seconds. Please try again with a smaller schema or check your network connection.`);
      }
    }

    if (error.message && !error.message.includes('Request failed')) {
      if (error.message.includes('Failed to fetch') || error.message.includes('NetworkError')) {
        throw new Error('Network error: Unable to connect to the server. Please check your internet connection and try again.');
      }
    }

    throw error;
  }
};

export const exportPgSchema = async (
  graphJson: Record<string, any>,
  url?: string,
  signal?: AbortSignal,
  timeoutMs = 30000
): Promise<string> => {
  const endpoint = url || import.meta.env['VITE_EXPORT_PGSCHEMA_ENDPOINT'];

  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), timeoutMs);

  const combinedSignal = signal
    ? (() => {
        const combined = new AbortController();
        signal.addEventListener('abort', () => combined.abort());
        timeoutController.signal.addEventListener('abort', () => combined.abort());
        return combined.signal;
      })()
    : timeoutController.signal;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        graph_json: graphJson,
      }),
      signal: combinedSignal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const errorMessage = errorData?.detail || `Request failed with status ${response.status}`;
      throw new Error(errorMessage);
    }

    const result = await response.json();
    return result.pgschema_content;
  } catch (error: any) {
    clearTimeout(timeoutId);

    if (error.name === 'AbortError' || timeoutController.signal.aborted) {
      if (signal?.aborted) {
        throw new Error('Request was cancelled.');
      } else {
        throw new Error(`Request timed out after ${timeoutMs / 1000} seconds.`);
      }
    }

    if (error.message?.includes('Failed to fetch') || error.message?.includes('NetworkError')) {
      throw new Error('Network error: Unable to connect to the server.');
    }

    throw error;
  }
};

export const translateLinkMLOO = async (
  yamlContent: string,
  url?: string,
  signal?: AbortSignal,
  timeoutMs: number = 30000
): Promise<TranslateLinkMLOOResponse> => {
  const endpoint = url || import.meta.env['VITE_LINKML_OO_TRANSLATE_ENDPOINT'];
  
  // Create timeout controller
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), timeoutMs);
  
  // Combine abort signals
  const combinedSignal = signal 
    ? (() => {
        const combined = new AbortController();
        signal.addEventListener('abort', () => combined.abort());
        timeoutController.signal.addEventListener('abort', () => combined.abort());
        return combined.signal;
      })()
    : timeoutController.signal;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        yaml_content: yamlContent,
        return_visual: true,
      }),
      signal: combinedSignal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      let errorMessage = errorData?.detail || `Request failed with status ${response.status}`;
      
      // Improve error messages
      if (response.status === 400) {
        errorMessage = `Invalid LinkML schema: ${errorData?.detail || 'Please check your YAML format.'}`;
      } else if (response.status === 500) {
        errorMessage = `Server error: ${errorData?.detail || 'The server encountered an error processing your schema.'}`;
      } else if (response.status === 503) {
        errorMessage = 'Service temporarily unavailable. Please try again later.';
      } else if (response.status === 0 || response.status === 408) {
        errorMessage = 'Request timed out. The server took too long to respond.';
      }
      
      throw new Error(errorMessage);
    }

    return response.json();
  } catch (error: any) {
    clearTimeout(timeoutId);
    
    // Handle abort/timeout errors
    if (error.name === 'AbortError' || timeoutController.signal.aborted) {
      if (signal?.aborted) {
        throw new Error('Request was cancelled.');
      } else {
        throw new Error(`Request timed out after ${timeoutMs / 1000} seconds. Please try again with a smaller schema or check your network connection.`);
      }
    }
    
    // Handle network errors
    if (error.message && !error.message.includes('Request failed')) {
      if (error.message.includes('Failed to fetch') || error.message.includes('NetworkError')) {
        throw new Error('Network error: Unable to connect to the server. Please check your internet connection and try again.');
      }
    }
    
    throw error;
  }
};
