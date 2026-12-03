import {
  test, expect, action, activity, answer, createQuestion, login, openQuestion, output, publishAnswer,
} from '../baseline/helpers';

test('T21 WB03 - Score reorders two answers in my activity', async ({ browser, page }, info) => {
  const older = 'How does React state update?';
  const newer = await createQuestion(browser, info, 'question_creator', 'How should I measure render time?');
  await login(page, 'activity_user');
  await openQuestion(page, older);
  await expect(output(answer(page, 'Stack User'), 'Score')).toHaveText('5');
  await openQuestion(page, newer);
  await publishAnswer(page, 'Compare the next render with the previous commit.');
  await expect(output(answer(page, 'Stack User'), 'Score')).toHaveText('0');
  const content = await activity(page, 'Answers');
  const parents = action(content, older).or(action(content, newer));

  await action(content, 'Newest').click();
  await expect(parents).toHaveText([newer, older]);
  await action(content, 'Score').click();
  await expect(parents, 'The older 5-point answer should precede the new 0-point answer')
    .toHaveText([older, newer]);
});
