import { connect } from 'react-redux';
import { getFileFromLocalStorage, pickDiagramCancel } from '../actions/storage';
import { deleteGraphFromLocalStorage } from '../actions/localStorage';
import { removeFromRecentStorage } from '../actions/recentStorage';
import { forgetSchema } from '../utils/schemaMemory';
import LocalStoragePickerModal from '../components/LocalStoragePickerModal';

const mapStateToProps = (state) => {
  return {
    recentStorage: state.recentStorage.filter(
      (entry) => entry.mode === 'LOCAL_STORAGE'
    ),
  };
};

// What is remembered of a schema goes with it
const forget = (fileId) => (dispatch, getState) =>
  forgetSchema(getState().applicationDialogs.userData?.username, fileId);

const mapDispatchToProps = (dispatch) => {
  return {
    onPick: (fileId) => {
      dispatch(getFileFromLocalStorage(fileId));
    },
    onDelete: (fileId) => {
      deleteGraphFromLocalStorage(fileId);
      dispatch(removeFromRecentStorage('LOCAL_STORAGE', fileId));
      dispatch(forget(fileId));
    },
    onDeleteMany: (fileIds) => {
      fileIds.forEach((fileId) => {
        deleteGraphFromLocalStorage(fileId);
        dispatch(removeFromRecentStorage('LOCAL_STORAGE', fileId));
        dispatch(forget(fileId));
      });
    },
    onCancel: () => {
      dispatch(pickDiagramCancel());
    },
  };
};

export default connect(
  mapStateToProps,
  mapDispatchToProps
)(LocalStoragePickerModal);
