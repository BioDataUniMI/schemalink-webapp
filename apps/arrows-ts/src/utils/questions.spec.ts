import { describe, expect, it } from 'vitest';
import { missingPrompt, toQuestions } from '../components/QuestionsModal';

describe('Questions for the schema', () => {
  it('reads one question per line, without bullets and repetitions', () => {
    expect(toQuestions('- Who wrote it?\n\n2. When?\n Who wrote it?\n3D structures?')).toEqual(['Who wrote it?', 'When?', '3D structures?']);
  });

  it('asks only for what is missing', () => {
    const prompt = missingPrompt([
      { question: 'Who?', covered: true, uses: ['Author'], missing: '' },
      { question: 'When?', covered: false, uses: [], missing: 'A date.' },
    ]);
    expect(prompt).toContain('- When?\n  Missing: A date.');
    expect(prompt).not.toContain('Who?');
  });
});
