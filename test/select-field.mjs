export async function selectOption(trigger, selection) {
  await trigger.click();
  const menu = trigger.page().getByRole('listbox');
  if (typeof selection === 'string') {
    await menu.locator('[role="option"][data-value=' + JSON.stringify(selection) + ']').click();
  } else if ('label' in selection) {
    await menu.getByRole('option', {name: selection.label, exact: true}).click();
  } else {
    await menu.getByRole('option').nth(selection.index).click();
  }
}
