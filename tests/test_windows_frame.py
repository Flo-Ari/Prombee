import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from prombee.adapters.windows.frame import resize_hit

class FrameTests(unittest.TestCase):
    def test_native_resize_hit_regions_include_all_edges_and_corners(self):
        for scale in (1, 1.5, 2):
            w,h,b=round(1000*scale),round(800*scale),round(6*scale)
            for x,y,expected in [(0,0,13),(w-1,0,14),(0,h-1,16),(w-1,h-1,17),
                                 (0,h//2,10),(w-1,h//2,11),(w//2,0,12),(w//2,h-1,15),
                                 (w//2,h//2,0),(-1,0,0),(w,h,0)]:
                self.assertEqual(resize_hit(x,y,w,h,b),expected)
