// Spec section 3.4: LDENV_EXTRA_FILES (and its watch part, 9.2).
import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {envOf, probeOf, sandbox, type Sandbox} from '../harness/ldenv.js';

const DECL = 'LDENV_EXTRA_FILES=../dev/ports.env,../.localup/env';

function pkg(s: Sandbox, env = DECL): string {
	s.write('pkg/.env', env);
	return 'pkg';
}

describe('LDENV_EXTRA_FILES: precedence (spec 3.1, 3.4)', () => {
	it('EXTRA-001 .env < extra < .env.local < .env.<mode> < .env.<mode>.local < process env', async () => {
		const s = sandbox();
		pkg(s, `${DECL}\nA=env\nB=env\nC=env\nD=env\nE=env\nF=env`);
		s.write('dev/ports.env', 'A=x1\nB=x1\nC=x1\nD=x1\nE=x1\nF=x1');
		s.write('.localup/env', 'A=x2\nB=x2\nC=x2\nD=x2\nE=x2');
		s.write('pkg/.env.local', 'C=local\nD=local\nE=local\nF=local');
		s.write('pkg/.env.m', 'D=m\nE=m');
		s.write('pkg/.env.m.local', 'E=mlocal');
		const env = await envOf(s, ['-m', 'm'], {cwd: 'pkg', env: {G: 'proc'}});
		expect([env.A, env.B, env.C, env.D, env.E, env.F]).toEqual([
			'x2',
			'x2',
			'local',
			'm',
			'mlocal',
			'local',
		]);
		const env2 = await envOf(s, ['-m', 'm'], {cwd: 'pkg', env: {A: 'proc'}});
		expect(env2.A).toBe('proc');
	});

	it('EXTRA-002 keys only in .env stay, keys only in an extra file are added', async () => {
		const s = sandbox();
		pkg(s, `${DECL}\nONLY_ENV=1`);
		s.write('dev/ports.env', 'ONLY_EXTRA=2');
		const env = await envOf(s, [], {cwd: 'pkg'});
		expect(env.ONLY_ENV).toBe('1');
		expect(env.ONLY_EXTRA).toBe('2');
	});
});

describe('LDENV_EXTRA_FILES: references (spec 4.1)', () => {
	it('EXTRA-010 ${X:-d} in .env resolves to the extra file value', async () => {
		const s = sandbox();
		pkg(s, `${DECL}\nURL=http://127.0.0.1:\${PORT_RPC:-8545}`);
		s.write('dev/ports.env', 'PORT_RPC=1234');
		expect((await envOf(s, [], {cwd: 'pkg'})).URL).toBe('http://127.0.0.1:1234');
	});

	it('EXTRA-011 ${X:-d} in .env.<mode> too', async () => {
		const s = sandbox();
		pkg(s);
		s.write('pkg/.env.m', 'URL=${PORT_RPC:-8545}');
		s.write('dev/ports.env', 'PORT_RPC=1234');
		expect((await envOf(s, ['-m', 'm'], {cwd: 'pkg'})).URL).toBe('1234');
	});

	it('EXTRA-012/013 ${X}: the second extra file over the first, the first when the second is missing', async () => {
		const s = sandbox();
		pkg(s, `${DECL}\nURL=\${PORT_RPC}`);
		s.write('dev/ports.env', 'PORT_RPC=1');
		expect((await envOf(s, [], {cwd: 'pkg'})).URL).toBe('1');
		s.write('.localup/env', 'PORT_RPC=2');
		expect((await envOf(s, [], {cwd: 'pkg'})).URL).toBe('2');
	});

	it('EXTRA-014/015 an extra file beats .env, and a reference sees that final value', async () => {
		const s = sandbox();
		pkg(s, `${DECL}\nOTHER=o\nPORT_RPC=fromenv\nURL=\${PORT_RPC}`);
		s.write('dev/ports.env', 'PORT_RPC=fromextra');
		const env = await envOf(s, [], {cwd: 'pkg'});
		expect(env.URL).toBe('fromextra');
		expect(env.PORT_RPC).toBe('fromextra');
	});

	it('EXTRA-016 references between extra files see the final values', async () => {
		const s = sandbox();
		pkg(s);
		s.write('dev/ports.env', 'A=${B:-none}');
		s.write('.localup/env', 'B=b');
		expect((await envOf(s, [], {cwd: 'pkg'})).A).toBe('b');
	});

	it('EXTRA-017 a reference in any file sees the final value of a key', async () => {
		const s = sandbox();
		pkg(s, `${DECL}\nBASE=base`);
		s.write('dev/ports.env', 'PORT=x');
		s.write('pkg/.env.local', 'PORT=${BASE:-nobase}');
		expect((await envOf(s, [], {cwd: 'pkg'})).PORT).toBe('base');
	});
});

describe('LDENV_EXTRA_FILES: declaration and files (spec 3.4)', () => {
	it('EXTRA-020 a missing extra file is silently ignored', async () => {
		const s = sandbox();
		pkg(s, `${DECL}\nA=1`);
		const r = await s.run(['probe'], {cwd: 'pkg'});
		expect(r.code).toBe(0);
		expect(r.stderr).toBe('');
		expect(probeOf(r).env.A).toBe('1');
	});

	it('EXTRA-022 paths in .env are relative to the declaring file', async () => {
		const s = sandbox();
		pkg(s, 'LDENV_EXTRA_FILES=./extra.env');
		s.write('pkg/extra.env', 'X=1');
		expect((await envOf(s, [], {cwd: 'pkg'})).X).toBe('1');
	});

	it('EXTRA-023 a declaration in .env.local wins over the one in .env', async () => {
		const s = sandbox();
		pkg(s, 'LDENV_EXTRA_FILES=a.env');
		s.write('pkg/.env.local', 'LDENV_EXTRA_FILES=b.env');
		s.write('pkg/a.env', 'X=a\nA=1');
		s.write('pkg/b.env', 'X=b');
		const env = await envOf(s, [], {cwd: 'pkg'});
		expect(env.X).toBe('b');
		expect('A' in env).toBe(false);
	});

	it('EXTRA-024 paths from the process env are relative to the current folder', async () => {
		const s = sandbox();
		s.write('pkg/sub/x.env', 'X=1');
		const env = await envOf(s, [], {cwd: 'pkg', env: {LDENV_EXTRA_FILES: 'sub/x.env'}});
		expect(env.X).toBe('1');
		expect(env.LDENV_EXTRA_FILES).toBe('sub/x.env'); // the environment passes as is
	});

	it('EXTRA-025 an empty process LDENV_EXTRA_FILES disables the files declared in .env', async () => {
		const s = sandbox();
		pkg(s);
		s.write('dev/ports.env', 'PORT_RPC=1');
		const env = await envOf(s, [], {cwd: 'pkg', env: {LDENV_EXTRA_FILES: ''}});
		expect('PORT_RPC' in env).toBe(false);
		expect(env.LDENV_EXTRA_FILES).toBe('');
	});

	it('XCLI-002 a declaration read from a file is not passed to the command', async () => {
		const s = sandbox();
		pkg(s);
		expect('LDENV_EXTRA_FILES' in (await envOf(s, [], {cwd: 'pkg'}))).toBe(false);
	});

	it('EXTRA-045 inside a chain, LDENV_EXTRA_FILES in the environment is not a declaration', async () => {
		const s = sandbox();
		s.write('pkg/x.env', 'X=1');
		s.mkdir('pkg');
		const env = await envOf(s, [], {
			cwd: 'pkg',
			env: {LDENV_EXTRA_FILES: 'x.env', LDENV_CONTEXT: JSON.stringify({mode: null, folders: []})},
		});
		expect('X' in env).toBe(false);
	});

	it('EXTRA-029 a declared LDENV_EXTRA_FILES is not expanded; items are trimmed, empty ones dropped', async () => {
		const s = sandbox();
		pkg(s, 'DIR=dev\nLDENV_EXTRA_FILES= ${DIR}/a.env , ,b.env,');
		s.write('pkg/${DIR}/a.env', 'A=literal');
		s.write('pkg/dev/a.env', 'A=expanded');
		s.write('pkg/b.env', 'B=b');
		const env = await envOf(s, [], {cwd: 'pkg'});
		expect(env.A).toBe('literal');
		expect(env.B).toBe('b');
	});

	it('EXTRA-028 without a declaration nothing outside the folder is read', async () => {
		const s = sandbox();
		s.write('pkg/.env', 'A=1');
		s.write('dev/ports.env', 'PORT_RPC=1');
		const env = await envOf(s, [], {cwd: 'pkg'});
		expect('PORT_RPC' in env).toBe(false);
		expect('LDENV_EXTRA_FILES' in env).toBe(false);
	});

	it('EXTRA-040 declared in a .env.<mode> it is ignored', async () => {
		const s = sandbox();
		s.write('pkg/.env.m', 'LDENV_EXTRA_FILES=x.env');
		s.write('pkg/x.env', 'X=1');
		const env = await envOf(s, ['-m', 'm'], {cwd: 'pkg'});
		expect('X' in env).toBe(false);
		expect('LDENV_EXTRA_FILES' in env).toBe(false);
	});

	it('EXTRA-041 declared in an override folder: that folder extra files, relative to it', async () => {
		const s = sandbox();
		s.write('.env', 'LDENV_EXTRA_FILES=dev/x.env');
		s.write('dev/x.env', 'X=root-extra');
		s.write('pkg/.env', 'LDENV_OVERRIDE_FOLDER=..\nLDENV_EXTRA_FILES=own.env\nX=pkg');
		s.write('pkg/own.env', 'Y=own');
		const env = await envOf(s, [], {cwd: 'pkg'});
		expect(env.X).toBe('root-extra');
		expect(env.Y).toBe('own');
	});

	it('EXTRA-044 an exported LDENV_EXTRA_FILES does not replace the inner package own', async () => {
		const s = sandbox();
		s.write('.env', 'LDENV_EXTRA_FILES=dev/x.env');
		s.write('dev/x.env', 'X=root-extra');
		s.write('pkg/.env', 'LDENV_EXTRA_FILES=own.env');
		s.write('pkg/own.env', 'Y=own');
		const r = await s.run(['-P', 'sh', '-c', 'cd pkg && ldenv probe']);
		const env = probeOf(r).env;
		expect(env.X).toBe('root-extra');
		expect(env.Y).toBe('own');
	});

	it('EXTRA-042 an extra path that is a folder is ignored', async () => {
		const s = sandbox();
		pkg(s, 'LDENV_EXTRA_FILES=dir');
		s.mkdir('pkg/dir');
		const r = await s.run(['probe'], {cwd: 'pkg'});
		expect(r.code).toBe(0);
	});

	it('EXTRA-043 an absolute path', async () => {
		const s = sandbox();
		const file = s.write('abs.env', 'X=abs');
		expect((await envOf(s, [], {cwd: '.', env: {LDENV_EXTRA_FILES: file}})).X).toBe('abs');
	});
});

describe('LDENV_EXTRA_FILES: the 0.7 name', () => {
	it('EXTRA-050 ENV_EXTRA_FILES in a file is an error naming the new name', async () => {
		const s = sandbox();
		s.write('.env', 'ENV_EXTRA_FILES=x.env');
		const r = await s.run(['probe']);
		expect(r.code).toBe(2);
		expect(r.stderr).toBe(
			`ldenv: ${s.path('.env')}: ENV_EXTRA_FILES is renamed LDENV_EXTRA_FILES\n`,
		);
	});
});

describe('LDENV_EXTRA_FILES: CLI (spec 3.4, 3.5)', () => {
	it('XCLI-001 @@X resolves from the extra files, the second over the first', async () => {
		const s = sandbox();
		pkg(s);
		s.write('dev/ports.env', 'PORT_RPC=8545\nPORT_WEB=5173');
		s.write('.localup/env', 'PORT_RPC=29280');
		const r = await s.run(['probe', '@@PORT_RPC', '@@PORT_WEB'], {cwd: 'pkg'});
		expect(probeOf(r).argv).toEqual(['29280', '5173']);
	});

	it('XCLI-003 a nested ldenv in another folder reads the same extra files', async () => {
		const s = sandbox();
		pkg(s);
		s.write('a/b/other/.env', 'OTHER=1');
		s.write('dev/ports.env', 'PORT_RPC=8545');
		const other = s.path('a/b/other');
		// -P: the outer ldenv must not substitute the inner command @@
		const r = await s.run(['-P', 'sh', '-c', `cd "${other}" && ldenv probe @@PORT_RPC @@OTHER`], {
			cwd: 'pkg',
		});
		expect(r.stderr).toBe('');
		expect(r.code).toBe(0);
		expect(probeOf(r).argv).toEqual(['8545', '1']);
	});

	it('XCLI-004 an empty process value wins over the files', async () => {
		const s = sandbox();
		pkg(s, `${DECL}\nKEY=fromenv`);
		s.write('dev/ports.env', 'KEY=fromports');
		expect((await envOf(s, [], {cwd: 'pkg', env: {KEY: ''}})).KEY).toBe('');
	});
});

describe('LDENV_EXTRA_FILES: watch (spec 9.2)', () => {
	function start(s: Sandbox) {
		return s.start(['-w', 'echo', 'port=@@PORT_RPC'], {cwd: 'pkg'});
	}

	it('XWATCH-001 a change to an extra file restarts the command', async () => {
		const s = sandbox();
		pkg(s);
		s.write('dev/ports.env', 'PORT_RPC=8545');
		const w = start(s);
		await w.waitFor('port=8545\n');
		s.write('dev/ports.env', 'PORT_RPC=9999');
		await w.waitFor('port=9999\n');
		expect(w.stderr).toBe(`ldenv: ${s.path('dev/ports.env')} changed, restarting\n`);
	});

	it('XWATCH-002 a missing extra file (and its folder) created later', async () => {
		const s = sandbox();
		pkg(s);
		s.write('dev/ports.env', 'PORT_RPC=8545');
		const w = start(s);
		await w.waitFor('port=8545\n');
		fs.mkdirSync(s.path('.localup'));
		fs.writeFileSync(s.path('.localup/env'), 'PORT_RPC=29280');
		await w.waitFor('port=29280\n');
		fs.writeFileSync(s.path('.localup/env'), 'PORT_RPC=29281');
		await w.waitFor('port=29281\n');
	});

	it('XWATCH-006 a missing extra file several folders deep', async () => {
		const s = sandbox();
		pkg(s, 'LDENV_EXTRA_FILES=../x/y/z/extra.env\nPORT_RPC=0');
		const w = start(s);
		await w.waitFor('port=0\n');
		s.write('x/y/z/extra.env', 'PORT_RPC=7');
		await w.waitFor('port=7\n');
	});

	it('XWATCH-004 the folder of an extra file replaced', async () => {
		const s = sandbox();
		pkg(s);
		s.write('dev/ports.env', 'PORT_RPC=8545');
		s.write('.localup/env', 'PORT_RPC=29280');
		const w = start(s);
		await w.waitFor('port=29280\n');
		s.rm('.localup');
		fs.mkdirSync(s.path('.localup'));
		fs.writeFileSync(s.path('.localup/env'), 'PORT_RPC=29281');
		await w.waitFor('port=29281\n');
		fs.writeFileSync(s.path('.localup/env'), 'PORT_RPC=29282');
		await w.waitFor('port=29282\n');
	});

	it('XWATCH-005 a missing extra file created in an existing folder', async () => {
		const s = sandbox();
		pkg(s);
		s.write('dev/ports.env', 'PORT_RPC=8545');
		s.mkdir('.localup');
		const w = start(s);
		await w.waitFor('port=8545\n');
		fs.writeFileSync(s.path('.localup/env'), 'PORT_RPC=29280');
		await w.waitFor('port=29280\n');
	});

	it('XWATCH-003 an extra file removed', async () => {
		const s = sandbox();
		pkg(s);
		s.write('dev/ports.env', 'PORT_RPC=8545');
		s.write('.localup/env', 'PORT_RPC=29280');
		const w = start(s);
		await w.waitFor('port=29280\n');
		s.rm('.localup');
		await w.waitFor('port=8545\n');
	});

	it('XWATCH-007 a new LDENV_EXTRA_FILES list is watched after a reload', async () => {
		const s = sandbox();
		pkg(s, 'LDENV_EXTRA_FILES=a.env');
		s.write('pkg/a.env', 'PORT_RPC=a');
		s.write('pkg/b.env', 'PORT_RPC=b');
		const w = start(s);
		await w.waitFor('port=a\n');
		s.write('pkg/.env', 'LDENV_EXTRA_FILES=b.env');
		await w.waitFor('port=b\n');
		s.write(path.join('pkg', 'b.env'), 'PORT_RPC=b2');
		await w.waitFor('port=b2\n');
	});
});
