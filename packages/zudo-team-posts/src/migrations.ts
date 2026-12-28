export interface Migration {
	id: string;
	/** Files under `@takazudo/zudo-team-posts/migrations/`. */
	up: string;
	down: string;
	/** SHA-256 of the up file followed by the down file, as stored in `tp_migrations`. */
	checksum: string;
}
const step = (id: string, checksum: string): Migration => ({
	id,
	up: id + ".sql",
	down: id + ".down.sql",
	checksum,
});
/**
 * Every migration in the order hosts apply them. A released entry never
 * changes, because databases in use hold its checksum: add a new one instead.
 * 0004 was never used.
 */
export const migrations: readonly Migration[] = [
	step(
		"0001",
		"ea7d04fd4e7cf624cb7ac3e059b74834d3e460daccc3c6e0ce8968af52ed516c",
	),
	step(
		"0002",
		"f1b4ebf95c8571c486cb6290262c64b50c11d908c88b631c7fee1fba95b187b7",
	),
	step(
		"0003",
		"0a8483571420656b6cc7cf3f2b13f8f59e831e4a23c66168230bd9aefe16b463",
	),
	step(
		"0005",
		"9e511fc8f4a7b3203b7323e29100c727a562813aee73c6652886cc8ffdc25a62",
	),
	step(
		"0006",
		"6fb1af09fdac80b859c7eba6874bf665504d108b641bfed0609abf868456763a",
	),
	step(
		"0007",
		"80822ae95406bd41e6c884db49a832b4161f844a18a3921240635ece0f03bf96",
	),
	step(
		"0008",
		"a7850a75f37428372f2d04e8c842eb8e29ba09401f3c5b2f1e28c98426eb3ce3",
	),
	step(
		"0009",
		"2c1c1ddda717221d15505b3d52817daec615cbdeb371f5eeb04727b38d47a9fd",
	),
	step(
		"0010",
		"30a7d0ca1ceb774350ba3236b379969f0289d5f6a9cb0e262f8dee1b9fee5c53",
	),
	step(
		"0011",
		"6b8b0d1215b3cf4e10d7ec1ad0d9181ede7920e1efec8dd0fafc8df2839aaed9",
	),
	step(
		"0012",
		"5f45cf732297525729c150821541849413e2aec4d77c6a4d17ede7be01d63f70",
	),
	step(
		"0013",
		"987135dda28e2bdd44ed875d4e78f9fe8d7952d75b9aff3001d1740838449353",
	),
	step(
		"0014",
		"76f0f4822672f84ddabb60ce86b4da1c85391870f39fa83660b3d5a947432626",
	),
	step(
		"0015",
		"872b4870936557660eba2891bfa01aa70f7a251262eb0137b02ee698b162ca53",
	),
	step(
		"0016",
		"293a4df3da79aa27c3e925077b73ab26fed25991de8d786377187a2e6d238c40",
	),
	step(
		"0017",
		"8f7ce822d37f4759e89460ee6941719ec80c41ec2a7822b7de14f2aced15d9d6",
	),
	step(
		"0018",
		"9a4b92abc7d3991418c0ea98322b95206ea38294e2768fab0d40e97cb6950cfd",
	),
	step(
		"0019",
		"13eb78352ab1f8e329e6c2cdfa6ac228136d366d2a09253b7054e7e79c7715b3",
	),
	step(
		"0020",
		"241904947fac288379be5d6cb89c6058adc76f8b1ee426a3613e2a45045dad85",
	),
	step(
		"0021",
		"b84ca7692b60daa271083549c0eedcf4820ffbca68a5334bc801e110f97d8cdc",
	),
];
