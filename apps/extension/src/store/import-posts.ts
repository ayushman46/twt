import { create } from 'zustand';

/** The dialog "Import from another tool". `file`: one that was chosen before it opened. */
interface ImportState {
  open: boolean;
  file?: File;
}

export const useImport = create<ImportState>(() => ({ open: false }));

export const openImport = (file?: File) => useImport.setState({ open: true, file });
export const closeImport = () => useImport.setState({ open: false, file: undefined });

/** What a chosen file is, by its name: a table or a list goes to the import, everything else is read as a backup. */
export const isTableFile = (file: File): boolean => /\.(csv|tsv|tab|txt|xlsx?|ods)$/i.test(file.name);
