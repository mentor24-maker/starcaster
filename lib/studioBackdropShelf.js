'use strict';

/**
 * The backdrop shelf, readable from BOTH sides (video editor, SC-978): the
 * website lists it for the picker and checks a saved edit against it; the Mac
 * Mini fetches the file from Drive. Same arrangement as studioMusicShelf.js.
 */

function loadShelf() {
  return require('./studioBackdropShelf.json');
}

module.exports = { loadShelf };
