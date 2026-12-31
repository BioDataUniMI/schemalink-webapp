import { generateLocalFileId } from '../storage/localFileId';
import {
  accountUrlRegex,
  importJsonRegex,
  localUrlNoIdRegex,
  localUrlRegex,
} from '../middlewares/windowLocationHashMiddleware';
import { constructGraphFromFile } from '../storage/googleDriveStorage';
import {
  loadLegacyAppData,
  loadRecentlyAccessedDiagrams,
  saveGraphToLocalStorage,
} from '../actions/localStorage';
import { defaultName } from './diagramName';
import { Base64 } from 'js-base64';
import { getFileFromLocalStorage } from '../actions/storage';

export default function storage(
  state = initialiseStorageFromWindowLocationHash(),
  action
) {
  // A late save of the browser says nothing about the account
  if (state.mode === 'ACCOUNT' && action.type.startsWith('PUTTING_GRAPH')) {
    return state;
  }
  switch (action.type) {
    case 'GET_FILE_FROM_ACCOUNT':
      return { mode: 'ACCOUNT', status: 'GETTING', fileId: action.fileId };
    case 'SAVE_AS_ACCOUNT_DIAGRAM':
      return { mode: 'ACCOUNT', status: 'READY', fileId: action.fileId };
    case 'ACCOUNT_STATUS': {
      const { fileId, status, error, signedOut } = action;
      // The dialog of the browser storage uses the status too: it stays open
      if (state.mode !== 'ACCOUNT' || state.fileId !== fileId || state.status.startsWith('PICKING')) return state;
      if (status === 'READY') return { mode: 'ACCOUNT', status, fileId };
      return { ...state, status, ...(error ? { error, signedOut } : {}) };
    }
    case 'SAVE_AS_LOCAL_STORAGE_DIAGRAM':
    case 'NEW_LOCAL_STORAGE_DIAGRAM': {
      return {
        mode: 'LOCAL_STORAGE',
        status: 'POST',
        fileId: action.fileId ?? generateLocalFileId(),
      };
    }
    case 'PICK_DIAGRAM': {
      switch (action.mode) {
        case 'LOCAL_STORAGE':
          return {
            ...state,
            status: 'PICKING_FROM_LOCAL_STORAGE',
          };
        default:
          return state;
      }
    }
    case 'PICK_DIAGRAM_CANCEL': {
      return {
        ...state,
        status: 'READY',
      };
    }
    case 'GET_FILE_FROM_LOCAL_STORAGE': {
      return {
        mode: 'LOCAL_STORAGE',
        status: 'GET',
        fileId: action.fileId,
      };
    }
    case 'GETTING_GRAPH': {
      return {
        ...state,
        status: 'GETTING',
      };
    }
    case 'GETTING_GRAPH_SUCCEEDED': {
      return {
        ...state,
        status: 'READY',
      };
    }
    case 'POSTED_FILE_TO_LOCAL_STORAGE':
      return {
        ...state,
        status: 'READY',
      };
    case 'PUT_GRAPH':
      return {
        ...state,
        status: 'PUT',
      };
    case 'POSTING_GRAPH':
      return {
        ...state,
        status: 'POSTING',
      };
    case 'PUTTING_GRAPH':
      return {
        ...state,
        status: 'PUTTING',
      };
    case 'PUTTING_GRAPH_SUCCEEDED':
      return {
        ...state,
        status: 'READY',
      };
    case 'PUTTING_GRAPH_FAILED':
      return {
        ...state,
        status: 'FAILED',
      };

    default:
      return state;
  }
}

const initialiseStorageFromWindowLocationHash = () => {
  const hash = window.location.hash;

  const importJsonMatch = importJsonRegex.exec(hash);
  const localNoIdMatch = localUrlNoIdRegex.exec(hash);
  const localMatch = localUrlRegex.exec(hash);
  const accountMatch = accountUrlRegex.exec(hash);

  if (importJsonMatch) {
    const b64Json = importJsonMatch[1];
    try {
      const data = JSON.parse(Base64.decode(b64Json));
      return storeNewDiagramInLocalStorage(data);
    } catch (e) {
      console.log(e);
      return newLocalFile();
    }
  } else if (localNoIdMatch) {
    const data = loadLegacyAppData();
    if (data) {
      return storeNewDiagramInLocalStorage(data);
    } else {
      return newLocalFile();
    }
  } else if (localMatch) {
    const fileId = localMatch[1];
    return {
      mode: 'LOCAL_STORAGE',
      status: 'GET',
      fileId,
    };
  } else if (accountMatch) {
    return {
      mode: 'ACCOUNT',
      status: 'GET',
      fileId: accountMatch[1],
    };
  } else {
    const recentlyAccessed = loadRecentlyAccessedDiagrams() || [];
    const valid = (Array.isArray(recentlyAccessed) ? recentlyAccessed : [])
      .filter((e) => e && e.fileId && typeof e.diagramName === 'string');
    if (valid.length > 0) {
      const mostRecentlyAccessed = valid[0];
      return {
        mode: mostRecentlyAccessed.mode,
        status: 'GET',
        fileId: mostRecentlyAccessed.fileId,
      };
    } else {
      return newLocalFile();
    }
  }
};

const newLocalFile = () => {
  const fileId = generateLocalFileId();
  return {
    mode: 'LOCAL_STORAGE',
    status: 'POST',
    fileId,
  };
};

export const handleImportMessage = (message) => {
  if (message.origin !== 'http://localhost:8000')
    return {
      type: 'IGNORE',
    };
  const data = JSON.parse(message.data);
  const graph = constructGraphFromFile(data).graph;
  const diagramName = data.name || defaultName;
  const fileId = generateLocalFileId();
  saveGraphToLocalStorage(fileId, { graph, diagramName });
  return getFileFromLocalStorage(fileId);
};

const storeNewDiagramInLocalStorage = (data) => {
  const graph = constructGraphFromFile(data).graph;
  const diagramName = data.name || defaultName;
  const fileId = generateLocalFileId();
  saveGraphToLocalStorage(fileId, { graph, diagramName });
  return {
    mode: 'LOCAL_STORAGE',
    status: 'GET',
    fileId,
  };
};
