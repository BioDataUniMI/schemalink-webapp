import React, { useState } from 'react';
import { Button, Form } from 'semantic-ui-react';
import { CommandKind } from '@neo4j-arrows/model';
import { useSolveFinding } from '../utils/intelligentOperations';

// Shown in the dialog, where the user can say which class to add
const ADD_CLASS =
  'Add one class that is important in this domain and that the schema does not have yet, ' +
  'with a description, a few attributes, and the relationships that connect it to the current classes.';

export const GeneralToolbox = ({ onPlusNodeClick, empty }) => {
  const { start, starting } = useSolveFinding();
  const [denied, setDenied] = useState('');
  return (
    <Form.Field>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 6 }}>
        <Button primary type="button" size="small" icon="circle" content="Add Class" style={{ margin: 0 }} onClick={onPlusNodeClick} />
        {import.meta.env.VITE_OPENAI_ENABLED && (
          // A disabled button shows no title
          <span title={empty
            ? 'Add a first class, or use Generate in the menu to start from a description.'
            : 'Let the model propose a class for this schema. You review it first. Uses one intelligent operation.'}>
            <Button basic color="blue" type="button" size="small" icon="magic" content="Add Class with AI" style={{ margin: 0 }}
              loading={starting} disabled={empty || starting}
              onClick={async () => setDenied(await start(CommandKind.OpenGPTDialog, ADD_CLASS))} />
          </span>
        )}
      </div>
      {denied && <div role="alert" style={{ color: '#b91c1c', marginTop: 6 }}>{denied}</div>}
    </Form.Field>
  );
};
