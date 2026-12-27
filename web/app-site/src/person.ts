/** Who is signed in, for the screens that show it. */
export const person = { name: '', email: '' };
export const accountLine = () => ({ body: `Signed in as ${person.name}`, again: false });
