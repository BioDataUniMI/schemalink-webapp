import { emptyGraph } from '@neo4j-arrows/model';
import { getPresentGraph } from '../selectors';
import { constructGraphFromFile } from '../storage/googleDriveStorage';
import { generateLocalFileId } from '../storage/localFileId';
import { defaultName } from '../reducers/diagramName';
import { AccountError, accountSchemas } from '../utils/accountSchemas';
import { createSaver } from '../utils/accountSaver';
import { sanitizeInternalGraph } from '../utils/sanitizeGraph';
import { forgetSchema } from '../utils/schemaMemory';
import { showError, showWarning } from '../utils/toast';
import { gettingDiagramNameSucceeded } from './diagramName';
import { saveGraphToLocalStorage } from './localStorage';
import { removeFromRecentStorage, updateRecentStorage } from './recentStorage';
import { gettingGraphSucceeded, newLocalStorageDiagram } from './storage';

type Dispatch = (action: any) => any;
type GetState = () => any;

let store: { dispatch: Dispatch; getState: GetState };
export const connectAccountStorage = (current: typeof store) => { store = current; };

export const isCurrent = (id: string) => {
  const { mode, fileId } = store.getState().storage;
  return mode === 'ACCOUNT' && fileId === id;
};

export const saver = createSaver(accountSchemas, (id, status, error) => {
  if (!isCurrent(id)) {
    if (status === 'FAILED') rescue(id);
    return;
  }
  const { storage } = store.getState();
  if (error && storage.error !== error.message) {
    showError(`${error.message} ${error.status === 401 ? 'Your changes will be saved afterwards.'
      : error.status === 0 || error.status >= 500 ? 'Your last changes are not saved yet: trying again.'
      : 'Your last changes are not saved: use Save As to keep them.'}`, { duration: 9000 });
  }
  store.dispatch({ type: 'ACCOUNT_STATUS', fileId: id, status, error: error?.message, signedOut: error?.status === 401 });
});

/** Keep in the browser the changes that the account refused, before the page forgets them. */
export const rescue = (id: string) => {
  const snapshot = saver.unsaved(id);
  if (!snapshot) return;
  saver.forget(id);
  const fileId = generateLocalFileId();
  const diagramName = `${snapshot.name} (unsaved changes)`;
  saveGraphToLocalStorage(fileId, { graph: snapshot.graph, diagramName });
  store.dispatch(updateRecentStorage('LOCAL_STORAGE', fileId, diagramName));
  showWarning('Some changes could not be saved in your account. A copy is in the Web Browser storage.', { duration: 9000 });
};

const show = (id: string, revision: number, name: string, stored: any) => (dispatch: Dispatch, getState: GetState) => {
  // The same schema can be opened again to discard what was not saved
  rescue(id);
  dispatch({ type: 'GET_FILE_FROM_ACCOUNT', fileId: id });
  dispatch(gettingDiagramNameSucceeded(name));
  const { graph } = constructGraphFromFile(stored);
  dispatch(gettingGraphSucceeded(graph));
  saver.opened(id, revision, { name, graph: sanitizeInternalGraph(getPresentGraph(getState())) });
};

/** Open a schema of the account. The current one stays if this fails. */
export const openAccountSchema = (id: string) => async (dispatch: Dispatch) => {
  // The one on the canvas can be the same, with changes on their way
  await saver.flush();
  const { revision, name, graph } = await accountSchemas.load(id);
  dispatch(show(id, revision, name, graph));
};

// A schema that could not be opened because the session had expired
let wanted: string | undefined;

/** Open the schema in the address of the page, or an empty one. */
export const restoreAccountSchema = (id: string) => async (dispatch: Dispatch, getState: GetState) => {
  const waiting = () => isCurrent(id) && getState().storage.status === 'GETTING';
  try {
    const { revision, name, graph } = await accountSchemas.load(id);
    if (waiting()) dispatch(show(id, revision, name, graph));
  } catch (reason) {
    if (!waiting()) return;
    const { status, message } = reason as AccountError;
    if (status === 401) wanted = id;
    showError(status === 401 ? 'Log in to open the schema that is saved in your account.' : `The schema could not be opened. ${message}`, { duration: 9000 });
    dispatch(newLocalStorageDiagram());
  }
};

/** After a login: save what was waiting, and open the schema that needed it. */
export const resumeAccount = () => async (dispatch: Dispatch, getState: GetState) => {
  saver.flush();
  const id = wanted;
  wanted = undefined;
  const { nodes, relationships } = getPresentGraph(getState());
  if (id && nodes.length + relationships.length === 0) {
    await dispatch(openAccountSchema(id)).catch(({ message }: Error) => showError(message));
  }
};

export const newAccountSchema = () => async (dispatch: Dispatch) => {
  const graph = emptyGraph();
  const { id, revision } = await accountSchemas.create(defaultName, graph);
  dispatch(show(id, revision, defaultName, graph));
};

/** A copy of the current schema in the account, which becomes the current one. */
export const saveAsAccountSchema = (name: string) => async (dispatch: Dispatch, getState: GetState) => {
  const present = () => sanitizeInternalGraph(getPresentGraph(getState()));
  const graph = present();
  const { id, revision } = await accountSchemas.create(name, graph);
  saver.opened(id, revision, { name, graph });
  dispatch({ type: 'SAVE_AS_ACCOUNT_DIAGRAM', fileId: id, diagramName: name });
  // It can have changed during the request
  saver.changed(id, { name, graph: present() });
};

export const deleteAccountSchemas = (ids: string[]) => async (dispatch: Dispatch, getState: GetState) => {
  await accountSchemas.remove(ids);
  const username = getState().applicationDialogs.userData?.username;
  ids.forEach((id) => {
    saver.forget(id);
    // The server has already deleted its memory: this is the copy of the browser
    forgetSchema(username, id);
  });
  if (ids.some(isCurrent)) dispatch(newLocalStorageDiagram());
  ids.forEach((id) => dispatch(removeFromRecentStorage('ACCOUNT', id)));
};
