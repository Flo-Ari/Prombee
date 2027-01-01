import sys
from pathlib import Path
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'build_tools'))
from release_retention import retention_plan, apply_plan


class ReleaseRetentionTests(unittest.TestCase):
    def test_keeps_three_newest_published_versions_by_numeric_version(self):
        releases = [{'tagName': tag, 'isDraft': False} for tag in ['v2.0.9', 'v2.0.17', 'v2.0.18', 'v2.0.19']]
        tags = [r['tagName'] for r in releases] + ['v2.0.20', 'experiment']
        plan = retention_plan(releases, tags)
        self.assertEqual(plan, {'keep': ['v2.0.19', 'v2.0.18', 'v2.0.17'], 'delete': ['v2.0.9']})
        run = Mock()
        apply_plan(plan, releases, tags, run)
        self.assertEqual(run.call_count, 2)
        self.assertEqual(run.call_args_list[0].args[0][0:4], ['gh', 'release', 'delete', 'v2.0.9'])
        self.assertIn('repos/Flo-Ari/Prombee/git/refs/tags/v2.0.9', run.call_args.args[0])

    def test_fewer_than_three_releases_and_drafts_are_preserved(self):
        self.assertEqual(retention_plan([{'tagName': 'v2.0.19'}], ['v2.0.1'])['delete'], [])
        releases = [{'tagName': 'v2.0.19'}, {'tagName': 'v2.0.18'}, {'tagName': 'v2.0.17'},
                    {'tagName': 'v2.0.16', 'isDraft': True}]
        self.assertEqual(retention_plan(releases, ['v2.0.16'])['delete'], [])

    def test_first_stable_v2_excludes_old_releases_and_preserves_nonfinal_tags(self):
        releases = [{'tagName': tag} for tag in ['v1.0.6', 'v1.0.7', 'v2.0.0']]
        releases += [{'tagName': 'v2.0.1', 'isPrerelease': True},
                     {'tagName': 'v2.0.2', 'isDraft': True}]
        tags = [r['tagName'] for r in releases] + ['v1.0.4']
        self.assertEqual(retention_plan(releases, tags), {
            'keep': ['v2.0.0', 'v1.0.7'], 'delete': ['v1.0.6']})
        for tag in ['v1.0.7', 'v1.0.4', 'v2.0.1', 'v2.0.2']:
            run = Mock()
            with self.assertRaises(ValueError):
                apply_plan({'delete': [tag]}, releases, tags, run, protected=())
            run.assert_not_called()

    def test_v1_0_7_is_permanently_protected_from_pruning_and_deletion(self):
        releases = [{'tagName': tag, 'isDraft': False} for tag in ['v1.0.4', 'v1.0.5', 'v1.0.6', 'v1.0.7']]
        tags = [r['tagName'] for r in releases]
        self.assertEqual(retention_plan(releases, tags), {
            'keep': ['v1.0.7'],
            'delete': [],
        })
        future_releases = [{'tagName': tag, 'isDraft': False}
                           for tag in ['v1.0.6', 'v1.0.7', 'v1.0.8', 'v2.0.0', 'v2.0.1', 'v2.0.2']]
        future_tags = [r['tagName'] for r in future_releases]
        self.assertEqual(retention_plan(future_releases, future_tags), {
            'keep': ['v2.0.2', 'v2.0.1', 'v2.0.0', 'v1.0.7'],
            'delete': ['v1.0.6', 'v1.0.8'],
        })
        self.assertEqual(retention_plan(future_releases, future_tags, keep=1), {
            'keep': ['v2.0.2', 'v1.0.7'],
            'delete': ['v1.0.6', 'v1.0.8', 'v2.0.0', 'v2.0.1'],
        })
        tag_only_releases = [{'tagName': tag, 'isDraft': False} for tag in ['v2.0.0', 'v2.0.1', 'v2.0.2']]
        self.assertEqual(retention_plan(tag_only_releases, ['v1.0.7', 'v2.0.0', 'v2.0.1', 'v2.0.2']), {
            'keep': ['v2.0.2', 'v2.0.1', 'v2.0.0', 'v1.0.7'],
            'delete': [],
        })
        run = Mock()
        with self.assertRaisesRegex(ValueError, 'v1.0.7'):
            apply_plan({'keep': [], 'delete': ['v1.0.7']}, releases, tags, run)
        run.assert_not_called()


if __name__ == '__main__':
    unittest.main()
