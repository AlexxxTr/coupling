/** Does something for each item, and only starts the next one when that is done. */
export default async function oneByOne<Item>(
  items: readonly Item[],
  step: (item: Item) => Promise<unknown>,
): Promise<void> {
  await items.reduce(async (previousSteps, item) => {
    await previousSteps;
    await step(item);
  }, Promise.resolve());
}
