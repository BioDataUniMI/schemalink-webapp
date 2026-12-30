import type { SchemaEditCallback } from '../utils/schemaPreview';
import type { CheckTarget } from '../utils/schemaChecks';
import { Action } from 'redux';
import { retrieveHelpDismissed } from '../actions/localStorage';
import { Point } from '@neo4j-arrows/model';

export type ContextMenuState = {
  target: CheckTarget;
  open: boolean;
  x: number;
  y: number;
};

export type GptModalState = {
  open: boolean;
  startingPrompt: string;
  callback?: SchemaEditCallback;
  operationName?: string;
};

export type GptExplanationModalState = {
  open: boolean;
  explanation: string;
};

export type ApplicationDialogsState = {
  isAuthenticated: boolean,
  userData: any;
  showAuthDialog: boolean;
  showViewUsersDialog: boolean;
  showDashboardDialog: boolean;
  showSubscribeToPolicyDialog: boolean;
  showInfoAccountDialog: boolean;
  showExportDialog: boolean;
  showSaveAsDialog: boolean;
  showImportDialog: boolean;
  showHelpDialog: boolean;
  showHowToCiteDialog: boolean;
  showAcknowledgementsDialog: boolean;
  showEnumRegexDialog: boolean;
  showOntologiesDialog: boolean;
  contextMenu: ContextMenuState;
  // What the open report of problems is about
  schemaCheck: CheckTarget | null;
  // Whether the panel of the plan is open. It takes the place of the report.
  schemaPlan: boolean;
  gptModal: GptModalState;
  gptExplanationModal: GptExplanationModalState;
};

interface ShowContextMenuAction extends Action<'SHOW_CONTEXT_MENU'> {
  target: CheckTarget;
  canvasPosition: Point;
}

interface ShowSchemaCheckAction extends Action<'SHOW_SCHEMA_CHECK'> {
  target: CheckTarget;
}

interface ShowGptModalAction extends Action<'SHOW_GPT_MODAL'> {
  startingPrompt: string;
  callback?: SchemaEditCallback;
  operationName?: string;
}

interface ShowGptExplanationModalAction
  extends Action<'SHOW_GPT_EXPLANATION_MODAL'> {
  explanation: string;
}

interface LoginSuccessAction extends Action<'LOGIN_SUCCESS'> {
  payload: {
    userData: any;
  };
}

interface LogoutSuccessAction extends Action<'LOGOUT_SUCCESS'> {}

interface DeleteAccountSuccessAction extends Action<'DELETE_ACCOUNT_SUCCESS'> {}

interface UpdateUserDataAction extends Action<'UPDATE_USER_DATA'> {
  payload: any;
}


type ApplicationDialogsAction =
  | LoginSuccessAction
  | LogoutSuccessAction
  | DeleteAccountSuccessAction
  | UpdateUserDataAction
  | ShowContextMenuAction
  | ShowSchemaCheckAction
  | ShowGptModalAction
  | ShowGptExplanationModalAction
  | Action<
      | 'SHOW_AUTH_DIALOG'
      | 'HIDE_AUTH_DIALOG'
      | 'SHOW_VIEW_USERS_DIALOG'
      | 'HIDE_VIEW_USERS_DIALOG'
      | 'SHOW_DASHBOARD_DIALOG'
      | 'HIDE_DASHBOARD_DIALOG'
      | 'SHOW_SUBSCRIBE_TO_POLICY_DIALOG'
      | 'HIDE_SUBSCRIBE_TO_POLICY_DIALOG'
      | 'SHOW_INFO_ACCOUNT_DIALOG'
      | 'HIDE_INFO_ACCOUNT_DIALOG'
      | 'SHOW_EXPORT_DIALOG'
      | 'HIDE_EXPORT_DIALOG'
      | 'HIDE_GPT_MODAL'
      | 'HIDE_GPT_EXPLANATION_MODAL'
      | 'HIDE_CONTEXT_MENU'
      | 'HIDE_SCHEMA_CHECK'
      | 'SHOW_SCHEMA_PLAN'
      | 'HIDE_SCHEMA_PLAN'
      | 'SHOW_SAVE_AS_DIALOG'
      | 'HIDE_SAVE_AS_DIALOG'
      | 'SHOW_IMPORT_DIALOG'
      | 'HIDE_IMPORT_DIALOG'
      | 'SHOW_HELP_DIALOG'
      | 'HIDE_HELP_DIALOG'
      | 'SHOW_HOW_TO_CITE_DIALOG'
      | 'HIDE_HOW_TO_CITE_DIALOG'
      | 'SHOW_ACKNOWLEDGEMENTS_DIALOG'
      | 'HIDE_ACKNOWLEDGEMENTS_DIALOG'
      | 'SHOW_ENUM_REGEX_DIALOG'
      | 'HIDE_ENUM_REGEX_DIALOG'
      | 'SHOW_ONTOLOGIES_DIALOG'
      | 'HIDE_ONTOLOGIES_DIALOG'
    >;

export default function applicationDialogs(
  state: ApplicationDialogsState = {
    isAuthenticated: false,
    userData: null,
    showAuthDialog: false,
    showViewUsersDialog: false,
    showDashboardDialog: false,
    showSubscribeToPolicyDialog: false,
    showInfoAccountDialog: false,
    showExportDialog: false,
    showSaveAsDialog: false,
    showImportDialog: false,
    showHowToCiteDialog: false,
    showAcknowledgementsDialog: false,
    showEnumRegexDialog: false,
    showOntologiesDialog: false,
    gptModal: { open: false, startingPrompt: '' },
    gptExplanationModal: { open: false, explanation: '' },
    contextMenu: { open: false, x: 0, y: 0, target: { kind: 'schema' } },
    schemaCheck: null,
    schemaPlan: false,
    showHelpDialog: !retrieveHelpDismissed(),
  },
  action: ApplicationDialogsAction
): ApplicationDialogsState {
  switch (action.type) {
    case 'LOGIN_SUCCESS':
      return {
        ...state,
        isAuthenticated: true,
        userData: action.payload.userData,
      };

    case 'LOGOUT_SUCCESS':
      return {
        ...state,
        isAuthenticated: false,
        userData: null,
      };

      case 'DELETE_ACCOUNT_SUCCESS':
        return {
          ...state,
          isAuthenticated: false,
          userData: null,
        };

    case 'SHOW_AUTH_DIALOG':
      return {
        ...state,
        showAuthDialog: true,
      };

    case 'HIDE_AUTH_DIALOG':
      return {
        ...state,
        showAuthDialog: false,
      };

    case 'SHOW_VIEW_USERS_DIALOG':
      return {
        ...state,
        showViewUsersDialog: true,
      };

    case 'HIDE_VIEW_USERS_DIALOG':
      return {
        ...state,
        showViewUsersDialog: false,
      };

    case 'SHOW_DASHBOARD_DIALOG':
      return {
        ...state,
        showDashboardDialog: true,
      };

    case 'HIDE_DASHBOARD_DIALOG':
      return {
        ...state,
        showDashboardDialog: false,
      };

    case 'SHOW_SUBSCRIBE_TO_POLICY_DIALOG':
      return {
        ...state,
        showSubscribeToPolicyDialog: true,
      };

    case 'HIDE_SUBSCRIBE_TO_POLICY_DIALOG':
      return {
        ...state,
        showSubscribeToPolicyDialog: false,
      };

    case 'SHOW_INFO_ACCOUNT_DIALOG':
      return {
        ...state,
        showInfoAccountDialog: true,
      };
    
    case 'HIDE_INFO_ACCOUNT_DIALOG':
      return {
        ...state,
        showInfoAccountDialog: false,
      };

    case 'SHOW_EXPORT_DIALOG':
      return {
        ...state,
        showExportDialog: true,
      };

    case 'HIDE_EXPORT_DIALOG':
      return {
        ...state,
        showExportDialog: false,
      };

    case 'SHOW_GPT_MODAL':
      return {
        ...state,
        gptModal: {
          open: true,
          startingPrompt: action.startingPrompt,
          callback: action.callback,
          operationName: action.operationName,
        },
      };

    case 'HIDE_GPT_MODAL':
      return {
        ...state,
        gptModal: {
          open: false,
          startingPrompt: '',
          callback: undefined,
        },
      };

    case 'SHOW_GPT_EXPLANATION_MODAL':
      return {
        ...state,
        gptExplanationModal: {
          open: true,
          explanation: action.explanation,
        },
      };

    case 'HIDE_GPT_EXPLANATION_MODAL':
      return {
        ...state,
        gptExplanationModal: {
          open: false,
          explanation: '',
        },
      };

    case 'SHOW_SCHEMA_CHECK':
      return { ...state, schemaCheck: action.target, schemaPlan: false };

    case 'HIDE_SCHEMA_CHECK':
      return { ...state, schemaCheck: null };

    case 'SHOW_SCHEMA_PLAN':
      return { ...state, schemaPlan: true, schemaCheck: null };

    case 'HIDE_SCHEMA_PLAN':
      return { ...state, schemaPlan: false };

    case 'SHOW_CONTEXT_MENU':
      return {
        ...state,
        contextMenu: {
          ...state.contextMenu,
          open: true,
          target: action.target,
          x: action.canvasPosition.x,
          y: action.canvasPosition.y,
        },
      };

    case 'HIDE_CONTEXT_MENU':
      return {
        ...state,
        contextMenu: { ...state.contextMenu, open: false },
      };

    case 'SHOW_SAVE_AS_DIALOG':
      return {
        ...state,
        showSaveAsDialog: true,
      };

    case 'HIDE_SAVE_AS_DIALOG':
      return {
        ...state,
        showSaveAsDialog: false,
      };

    case 'SHOW_IMPORT_DIALOG':
      return {
        ...state,
        showImportDialog: true,
      };

    case 'HIDE_IMPORT_DIALOG':
      return {
        ...state,
        showImportDialog: false,
      };

    case 'SHOW_HELP_DIALOG':
      return {
        ...state,
        showHelpDialog: true,
      };

    case 'HIDE_HELP_DIALOG':
      return {
        ...state,
        showHelpDialog: false,
      };

    case 'SHOW_HOW_TO_CITE_DIALOG':
      return {
        ...state,
        showHowToCiteDialog: true,
      };

    case 'HIDE_HOW_TO_CITE_DIALOG':
      return {
        ...state,
        showHowToCiteDialog: false,
      };

    case 'SHOW_ACKNOWLEDGEMENTS_DIALOG':
      return {
        ...state,
        showAcknowledgementsDialog: true,
      };

    case 'HIDE_ACKNOWLEDGEMENTS_DIALOG':
      return {
        ...state,
        showAcknowledgementsDialog: false,
      };

    case 'SHOW_ENUM_REGEX_DIALOG':
      return {
        ...state,
        showEnumRegexDialog: true,
      };

    case 'HIDE_ENUM_REGEX_DIALOG':
      return {
        ...state,
        showEnumRegexDialog: false,
      };

    case 'SHOW_ONTOLOGIES_DIALOG':
      return {
        ...state,
        showOntologiesDialog: true,
      };

    case 'HIDE_ONTOLOGIES_DIALOG':
      return {
        ...state,
        showOntologiesDialog: false,
      };

    case 'UPDATE_USER_DATA':
      return {
        ...state,
        userData: {
          ...state.userData,
          ...action.payload
        }
      };

    default:
      return state;
  }
}
