import { connect } from 'react-redux';
import SaveAsModal from '../components/SaveAsModal';
import { hideSaveAsDialog } from '../actions/applicationDialogs';
import { saveAsNewDiagram } from '../actions/storage';
import { saveAsAccountSchema } from '../actions/accountStorage';

const mapStateToProps = (state) => {
  return {
    diagramName: state.diagramName,
    mode: state.storage.mode,
    loggedIn: state.applicationDialogs.isAuthenticated,
  };
};

const mapDispatchToProps = (dispatch) => {
  return {
    // The dialog stays open, with the reason, if the account refuses the schema
    onCreate: async (newDiagramName, mode) => {
      if (mode === 'ACCOUNT') await dispatch(saveAsAccountSchema(newDiagramName));
      else dispatch(saveAsNewDiagram(newDiagramName));
      dispatch(hideSaveAsDialog());
    },
    onCancel: () => {
      dispatch(hideSaveAsDialog());
    },
  };
};

export default connect(mapStateToProps, mapDispatchToProps)(SaveAsModal);
