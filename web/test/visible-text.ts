/** The text of a rendered page as a visitor reads it, on one line. */
export default function visibleText(html: string): string {
  const withoutComments = html.replace(/<!--.*?-->/g, '');
  const withoutTags = withoutComments.replace(/<[^>]+>/g, ' ');

  return withoutTags.replace(/\s+/g, ' ');
}
