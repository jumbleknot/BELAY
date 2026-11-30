# Data model: feature 022

- **LibraryList** (`contract/library-files.json`): `{ files: [{ path: string (repository-relative, POSIX), sha256:
  64-hex }] }`, sorted by `path`.
- **ContractFilesReport** (`check_setup` result `contract_files`): `{ in_step: string[], missing: string[],
  out_of_step: string[], unchecked: string[] }`; together they are exactly the listed paths.
- **SetupWarning** (020) gains code `contract_files_out_of_step`.
