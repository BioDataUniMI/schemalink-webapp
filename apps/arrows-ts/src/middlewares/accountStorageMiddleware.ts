import { ActionCreators as UndoActionCreators } from 'redux-undo';
import { connectAccountStorage, rescue, restoreAccountSchema, resumeAccount, saver } from '../actions/accountStorage';
import { newLocalStorageDiagram } from '../actions/storage';
import { getPresentGraph } from '../selectors';
import { sanitizeInternalGraph } from '../utils/sanitizeGraph';

const history = [UndoActionCreators.undo().type, UndoActionCreators.redo().type];

/** Saves in the account the schemas that are stored there. The others are up to storageMiddleware. */
export const accountStorageMiddleware = (store: any) => {
  connectAccountStorage(store);
  window.addEventListener('beforeunload', (event) => {
    if (!saver.hasPending()) return;
    saver.flush();
    event.preventDefault();
    event.returnValue = '';
  });

  return (next: any) => (action: any) => {
    const before = store.getState();
    const result = next(action);
    const after = store.getState();
    const { mode, status, fileId } = after.storage;

    if (before.storage.mode === 'ACCOUNT' && before.storage.fileId !== fileId) {
      rescue(before.storage.fileId);
      saver.flush();
    }

    if (action.type === 'LOGIN_SUCCESS') store.dispatch(resumeAccount());

    if (mode !== 'ACCOUNT') return result;

    if (['LOGOUT_SUCCESS', 'DELETE_ACCOUNT_SUCCESS'].includes(action.type)) {
      store.dispatch(newLocalStorageDiagram());
    } else if (status === 'GET') {
      store.dispatch({ type: 'GETTING_GRAPH' });
      store.dispatch(restoreAccountSchema(fileId));
    } else if (status !== 'GETTING' && action.type !== 'GETTING_GRAPH_SUCCEEDED') {
      const graph = getPresentGraph(after);
      const edited = (action.category === 'GRAPH' || history.includes(action.type)) && graph !== getPresentGraph(before);
      if (edited || action.type === 'RENAME_DIAGRAM') {
        saver.changed(fileId, { name: after.diagramName, graph: sanitizeInternalGraph(graph) });
      }
    }
    return result;
  };
};
