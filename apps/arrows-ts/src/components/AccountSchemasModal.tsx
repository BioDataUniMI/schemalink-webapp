import { useCallback, useEffect, useState } from 'react';
import { Button, Checkbox, Loader, Message, Modal, Table } from 'semantic-ui-react';
import formatDistanceToNow from 'date-fns/formatDistanceToNow';
import { AccountSchemas, accountSchemas } from '../utils/accountSchemas';

interface AccountSchemasModalProps {
  onOpen: (id: string) => Promise<void>;
  onDelete: (ids: string[]) => Promise<void>;
  onClose: () => void;
}

/** The schemas in the account: open one, or delete some to make room. */
const AccountSchemasModal = ({ onOpen, onDelete, onClose }: AccountSchemasModalProps) => {
  const [account, setAccount] = useState<AccountSchemas>();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = useCallback(async (task: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await task();
      return true;
    } catch (reason) {
      setError((reason as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  const reload = useCallback(async () => setAccount(await accountSchemas.list()), []);
  useEffect(() => { run(reload); }, [run, reload]);

  const open = async (id: string) => {
    if (!busy && await run(() => onOpen(id))) onClose();
  };
  const remove = async () => {
    const what = selected.length === 1 ? 'this schema' : `these ${selected.length} schemas`;
    if (!window.confirm(`Delete ${what} from your account? This operation is irreversible.`)) return;
    await run(async () => {
      await onDelete(selected);
      setSelected([]);
      await reload();
    });
  };
  const toggle = (id: string) =>
    setSelected((ids) => (ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]));

  const schemas = account?.schemas ?? [];
  return (
    <Modal size="small" centered={false} open onClose={onClose}>
      <Modal.Header>
        Schemas in your account
        {account && (
          <span style={{ float: 'right', fontSize: '0.75em', fontWeight: 400, color: '#64748b' }}>
            {schemas.length} of {account.limit} used
          </span>
        )}
      </Modal.Header>
      <Modal.Content scrolling>
        {error && <Message negative content={error} />}
        {account && !account.allowed && (
          <Message warning content={`${account.reason ?? ''} You can still open and delete your schemas, but not change them here.`} />
        )}
        {!account && busy && <Loader active inline="centered" />}
        {account && schemas.length === 0 && (
          <p>There are no schemas in your account yet.{account.allowed && ' To add the current one, use Save As.'}</p>
        )}
        {schemas.length > 0 && (
          <Table selectable>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell collapsing />
                <Table.HeaderCell>Name</Table.HeaderCell>
                <Table.HeaderCell>Last saved</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {schemas.map(({ id, name, updated }) => (
                <Table.Row key={id} active={selected.includes(id)} style={{ cursor: 'pointer' }} onClick={() => toggle(id)} onDoubleClick={() => open(id)}>
                  <Table.Cell collapsing>
                    <Checkbox aria-label={`Select ${name}`} checked={selected.includes(id)} />
                  </Table.Cell>
                  <Table.Cell style={{ overflowWrap: 'anywhere' }}>{name}</Table.Cell>
                  <Table.Cell>{formatDistanceToNow(new Date(updated), { addSuffix: true })}</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        )}
      </Modal.Content>
      <Modal.Actions>
        <Button onClick={onClose} content="Cancel" />
        <Button negative disabled={busy || selected.length === 0} onClick={remove} content="Delete" />
        <Button primary loading={busy} disabled={busy || selected.length !== 1} onClick={() => open(selected[0])} content="Open" />
      </Modal.Actions>
    </Modal>
  );
};

export default AccountSchemasModal;
