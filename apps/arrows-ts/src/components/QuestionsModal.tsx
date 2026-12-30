import React, { useState } from 'react';
import { Button, Form, Icon, Modal, TextArea } from 'semantic-ui-react';
import { QuestionAnswer, checkQuestions } from '@neo4j-arrows/api';
import { SpiresType, fromGraph, toYaml } from '@neo4j-arrows/linkml';
import { CommandKind, Graph } from '@neo4j-arrows/model';
import { operationDenied, recordOperation, useIntelligentOperation } from '../utils/intelligentOperations';
import { AiProgress } from './AiProgress';

const MAX_QUESTIONS = 20;
const MAX_LENGTH = 500;

export const toQuestions = (text: string) =>
  Array.from(new Set(text.split('\n').map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean)));

export const missingPrompt = (answers: QuestionAnswer[]) =>
  'Extend the schema so that it can answer these questions:\n' + answers.filter(({ covered }) => !covered)
    .map(({ question, missing }) => `- ${question}\n  Missing: ${missing}`).join('\n');

interface Props {
  graph: Graph;
  diagramName: string;
  username?: string;
  // Kept by the parent, so that the questions can be checked again after a change
  text: string;
  onTextChange: (text: string) => void;
  onClose: () => void;
}

export const QuestionsModal = ({ graph, diagramName, username, text, onTextChange, onClose }: Props) => {
  const [answers, setAnswers] = useState<QuestionAnswer[]>();
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const openOperation = useIntelligentOperation();
  const questions = toQuestions(text);
  const problem = questions.length > MAX_QUESTIONS ? `Enter up to ${MAX_QUESTIONS} questions.` :
    questions.some(({ length }) => length > MAX_LENGTH) ? `Each question can have up to ${MAX_LENGTH} characters.` : '';
  const covered = answers?.filter((answer) => answer.covered).length ?? 0;

  /** Run an action if the user has the permission for the operation. */
  const attempt = async (operation: string, action: () => Promise<void> | void) => {
    setLoading(true);
    setError('');
    try {
      const denied = await operationDenied(username, operation);
      if (denied) setError(denied);
      else await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not check the questions.');
    }
    setLoading(false);
  };

  const check = () => attempt('CheckQuestions', async () => {
    const schema = toYaml(fromGraph(diagramName, graph, SpiresType.LINKML));
    setChecking(true);
    try {
      setAnswers(await checkQuestions(questions, schema, import.meta.env.VITE_OPENAI_CHECK_QUESTIONS_ENDPOINT));
    } finally {
      setChecking(false);
    }
    if (!await recordOperation(username as string, 'CheckQuestions')) setError('Questions checked, but usage could not be recorded.');
  });

  const extend = () => attempt(CommandKind[CommandKind.CoverQuestions], () => {
    onClose();
    openOperation(CommandKind.CoverQuestions, missingPrompt(answers ?? []));
  });

  return (
    <Modal open size="small" onClose={() => !loading && onClose()} closeOnDimmerClick={false} closeIcon={!loading}>
      <Modal.Header>Questions for the schema</Modal.Header>
      <Modal.Content scrolling>
        <p>Write the questions that the graph should answer, one per line. The model tells which ones the schema already covers.</p>
        <Form>
          <TextArea
            aria-label="Questions"
            rows={6}
            disabled={loading}
            placeholder={'Which drugs treat a given disease?\nWhich genes are associated with a phenotype?'}
            value={text}
            onChange={(_, { value }) => {
              onTextChange(String(value ?? ''));
              setAnswers(undefined);
            }}
          />
        </Form>
        {checking && <AiProgress kind="questions">Checking which questions the schema can answer…</AiProgress>}
        {(problem || error) && <p role="alert" style={{ color: '#b91c1c', marginTop: 12 }}>{problem || error}</p>}
        {answers && <>
          <div role="status" style={{ margin: '16px 0 8px' }}><strong>{covered} of {answers.length} covered</strong></div>
          {answers.map((answer) => (
            <div key={answer.question} style={{ display: 'flex', gap: 10, padding: '10px 0', borderTop: '1px solid #e6e8eb' }}>
              <Icon name={answer.covered ? 'check circle' : 'minus circle'} color={answer.covered ? 'green' : 'orange'}
                aria-label={answer.covered ? 'Covered' : 'Not covered'} />
              <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                <strong>{answer.question}</strong>
                {answer.uses.length > 0 && <div style={{ color: '#64748b' }}>Uses: {answer.uses.join(', ')}</div>}
                {answer.missing && <div>Missing: {answer.missing}</div>}
              </div>
            </div>
          ))}
        </>}
      </Modal.Content>
      <Modal.Actions>
        <Button content="Close" disabled={loading} onClick={onClose} />
        {/* Without answers the main action is to check, then to add what is missing. */}
        <Button content={answers ? 'Check again' : 'Check questions'} primary={!answers} loading={loading && !answers}
          disabled={loading || !questions.length || !!problem} onClick={check} />
        {answers && covered < answers.length && (
          <Button primary icon="magic" content="Add what is missing" loading={loading} disabled={loading} onClick={extend}
            title="Propose changes that you can accept one by one. Uses one intelligent operation." />
        )}
      </Modal.Actions>
    </Modal>
  );
};
