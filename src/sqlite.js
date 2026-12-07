'use strict';

/**
 * A thin wrapper over Node's built-in SQLite (node:sqlite), shaped like the
 * small part of better-sqlite3's API this app uses: prepare/exec/close,
 * pragma(), and transaction().
 *
 * Why not better-sqlite3: it is a native addon, and its prebuilt binaries
 * link against glibc 2.29. Managed Node.js hosts on older systems (Hostinger
 * web hosting runs glibc 2.28) cannot load them and have no compiler to build
 * one, so the site could not start there. node:sqlite ships inside Node
 * itself, so there is nothing to download or compile.
 */

let DatabaseSync;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch {
  throw new Error(
    `Rice List needs Node.js 22.13 or later, which includes node:sqlite; this is ${process.version}.`
  );
}

class Database {
  constructor(filename, { readonly = false } = {}) {
    this.connection = new DatabaseSync(filename, { readOnly: readonly });
    this.depth = 0;
  }

  /**
   * Statements accept named parameters by bare name ({ id } for @id), as
   * better-sqlite3's do. That is node:sqlite's default too; set it anyway so
   * a change of default cannot break every query at once.
   */
  prepare(sql) {
    const statement = this.connection.prepare(sql);
    statement.setAllowBareNamedParameters(true);
    return statement;
  }

  exec(sql) {
    this.connection.exec(sql);
  }

  /** Run a PRAGMA and return its rows, e.g. pragma('table_info(flags)'). */
  pragma(text) {
    return this.connection.prepare(`PRAGMA ${text}`).all();
  }

  /**
   * Wrap fn so each call runs in a transaction: committed if fn returns,
   * rolled back if it throws. Calls nested inside another transaction use a
   * savepoint, so an inner failure caught by the outer function undoes only
   * the inner work — the same contract as better-sqlite3's transaction().
   */
  transaction(fn) {
    return (...args) => {
      const outermost = this.depth === 0;
      const savepoint = `sp_${this.depth}`;
      this.connection.exec(outermost ? 'BEGIN' : `SAVEPOINT ${savepoint}`);
      this.depth += 1;
      let result;
      try {
        result = fn(...args);
      } catch (error) {
        this.depth -= 1;
        this.undo(outermost, savepoint);
        throw error;
      }
      this.depth -= 1;
      try {
        this.connection.exec(outermost ? 'COMMIT' : `RELEASE ${savepoint}`);
      } catch (error) {
        this.undo(outermost, savepoint);
        throw error;
      }
      return result;
    };
  }

  undo(outermost, savepoint) {
    // A failed COMMIT can leave no transaction open, and then ROLLBACK throws;
    // don't let that error hide the one that matters.
    try {
      if (outermost) {
        this.connection.exec('ROLLBACK');
      } else {
        this.connection.exec(`ROLLBACK TO ${savepoint}`);
        this.connection.exec(`RELEASE ${savepoint}`);
      }
    } catch {
      // nothing was left to roll back
    }
  }

  close() {
    this.connection.close();
  }
}

module.exports = { Database };
