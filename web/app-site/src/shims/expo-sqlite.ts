/** There is no database in the browser. The app's shell asks for one and hands it to the record classes, which do not need it here. */
const none = {};
export const useSQLiteContext = () => none;
