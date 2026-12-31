/**
 * A subtask's time and its time zone, from the due button on its row and
 * from the row that adds a subtask.
 */
import { installDom } from './mounted-dom.mjs';
import { check, suite } from './harness.mjs';
installDom();

suite(async () => {
  const { desktopPage } = await import('./desktop-page.mjs');
  const { $, $$, cardOf, click, openTaskDetails, press, typeInto, until } = await import('./page-walk.mjs');
  const page = await desktopPage();
  const { list } = await page.call('/api/todo/lists', 'POST', { name: 'Shed' });
  const { task: parent } = await page.call('/api/todo/tasks', 'POST', { listId: list.id, text: 'Mend the gate' });
  await page.call('/api/todo/tasks', 'POST', { listId: list.id, parentTaskId: parent.id, text: 'Call the smith' });
  await page.mount();
  await until(() => Boolean(cardOf('Mend the gate')));
  await openTaskDetails('Mend the gate');
  await until(() => $$('.task-subtask-row[data-subtask-id]').length === 1);

  const stored = (words) =>
    page.board.query('SELECT due_on, due_time, due_zone, is_today FROM todo_tasks WHERE text = ?', [words])[0];
  const said = (words) => JSON.stringify(stored(words));
  const popover = () => $('.due-popover');
  const pickZone = async (search) => {
    click($('.due-popover .cal-ev-zone'));
    await until(() => Boolean($('.cal-ev-zone-search')));
    typeInto($('.cal-ev-zone-search'), search);
    await until(() => $$('.cal-ev-zone-item').length === 1);
    click($('.cal-ev-zone-item'));
  };

  click($('.task-subtask-quick button'));
  check('the due button opens the picker', await until(() => Boolean(popover())));
  check('which offers a time', Boolean($('.due-popover .popover-time-add')));
  check('and no zone before there is a time', !$('.due-popover .cal-ev-zone'));
  click($('.due-popover .popover-time-add'));
  check('a time is kept', await until(() => Boolean(stored('Call the smith')?.due_time)), said('Call the smith'));
  check('with today as its day', Boolean(stored('Call the smith')?.due_on));
  check('and the subtask is not moved to Today', !stored('Call the smith')?.is_today);
  check('the zone is offered then', await until(() => Boolean($('.due-popover .cal-ev-zone'))));
  await pickZone('Kiritimati');
  check(
    'a zone is kept',
    await until(() => stored('Call the smith')?.due_zone === 'Pacific/Kiritimati'),
    said('Call the smith')
  );
  check(
    'the picker says when that is here',
    await until(() => ($('.popover-zone-here')?.textContent ?? '').includes('your time')),
    $('.popover-zone-here')?.textContent
  );
  check(
    'the row shows a time',
    await until(() => ($('.task-subtask-meta .task-subtask-due')?.textContent ?? '').includes(':'))
  );
  click($('.due-popover .popover-time-clear'));
  check(
    'the time taken away takes the zone',
    await until(() => stored('Call the smith')?.due_time === null && stored('Call the smith')?.due_zone === null),
    said('Call the smith')
  );
  click($('.task-subtask-quick button'));
  await until(() => !popover());

  typeInto($('.task-subtask-add'), 'Oil the hinge');
  click($('.task-subtask-add-row .task-subtask-due'));
  await until(() => Boolean($('.due-popover .popover-time-add')));
  click($('.due-popover .popover-time-add'));
  await until(() => Boolean($('.due-popover .cal-ev-zone')));
  await pickZone('Kiritimati');
  press($('.task-subtask-add'), 'Enter');
  check(
    'a new subtask is made with its time and zone',
    await until(
      () => Boolean(stored('Oil the hinge')?.due_time) && stored('Oil the hinge')?.due_zone === 'Pacific/Kiritimati'
    ),
    said('Oil the hinge')
  );
});
