import React, { Component } from 'react';
import { Button, Form, Message, Modal, Input, Radio } from 'semantic-ui-react';
import { accountSchemas } from '../utils/accountSchemas';

class SaveAsModal extends Component {
  constructor(props) {
    super(props);
    this.state = {
      diagramName: 'Copy of ' + this.props.diagramName,
      mode: 'LOCAL_STORAGE',
      account: null, // { schemas, limit, allowed, reason }
      accountError: '',
      saving: false,
      error: '',
    };
  }

  async componentDidMount() {
    if (!this.props.loggedIn) return;
    try {
      const account = await accountSchemas.list();
      this.setState({ account });
      // Next to the current one, if there is room
      if (this.props.mode === 'ACCOUNT' && this.canUseAccount()) {
        this.setState({ mode: 'ACCOUNT' });
      }
    } catch (e) {
      this.setState({ accountError: e.message });
    }
  }

  canUseAccount = () => {
    const { account } = this.state;
    return !!account?.allowed && account.schemas.length < account.limit;
  };

  accountNote = () => {
    const { account, accountError } = this.state;
    if (!this.props.loggedIn) return 'Log in to use it. Available from the Gold plan.';
    if (accountError) return accountError;
    if (!account) return 'Checking…';
    if (!account.allowed) return account.reason;
    const used = `${account.schemas.length} of ${account.limit} used`;
    return this.canUseAccount() ? used : `${used}: delete one from Open to save another.`;
  };

  onChange = (event) => {
    this.setState({
      diagramName: event.target.value,
    });
  };

  onKeyPress = (e) => {
    if (e.key === 'Enter') {
      this.commit();
    }
  };

  commit = async () => {
    if (this.state.saving) return;
    this.setState({ saving: true, error: '' });
    try {
      await this.props.onCreate(this.state.diagramName, this.state.mode);
    } catch (e) {
      this.setState({ saving: false, error: e.message });
    }
  };

  render() {
    const { mode, saving, error, diagramName } = this.state;
    return (
      <Modal size="mini" open={true} onClose={this.props.onCancel}>
        <Modal.Header>Save as new schema…</Modal.Header>
        <Modal.Content>
          <Input
            fluid
            aria-label="Name"
            value={diagramName}
            onChange={this.onChange}
            onKeyPress={this.onKeyPress}
          />
          <Form style={{ marginTop: '1em' }}>
            <Form.Field>
              <Radio
                name="save-in"
                label="Web Browser storage"
                checked={mode === 'LOCAL_STORAGE'}
                onChange={() => this.setState({ mode: 'LOCAL_STORAGE' })}
              />
            </Form.Field>
            <Form.Field>
              <Radio
                name="save-in"
                label="Your account"
                checked={mode === 'ACCOUNT'}
                disabled={!this.canUseAccount()}
                onChange={() => this.setState({ mode: 'ACCOUNT' })}
              />
              <div style={{ marginLeft: '1.85em', fontSize: '0.85em', color: '#64748b' }}>
                {this.accountNote()}
              </div>
            </Form.Field>
          </Form>
          {error && <Message negative content={error} />}
        </Modal.Content>
        <Modal.Actions>
          <Button onClick={this.props.onCancel} content="Cancel" />
          <Button
            type="submit"
            onClick={this.commit}
            loading={saving}
            disabled={saving}
            positive
            content="Create"
          />
        </Modal.Actions>
      </Modal>
    );
  }
}

export default SaveAsModal;
