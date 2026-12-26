// Local sample plans always pass through the normal review and validation.
export const harbor = {
  "title": "海港航标 · 保留 15 秒原镜头，续接 8 秒环绕",
  "operations": [
    {
      "op": "node.add.shape",
      "id": "HarborBase",
      "name": "浮标 · 吃水底座",
      "position": [
        8,
        0.14,
        43
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 1.62,
        "height": 0.56
      },
      "material": {
        "color": "#cc3923"
      },
      "minDetail": 1
    },
    {
      "op": "node.add.shape",
      "id": "HarborRing",
      "name": "防撞橡胶圈",
      "position": [
        8,
        0.35,
        43
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 1.7,
        "height": 0.21
      },
      "material": {
        "color": "#273449"
      },
      "minDetail": 2
    },
    {
      "op": "node.add.shape",
      "id": "HarborDeck",
      "name": "橙色浮台",
      "position": [
        8,
        0.63,
        43
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 1.32,
        "height": 0.56
      },
      "material": {
        "color": "#ff792c"
      },
      "minDetail": 1
    },
    {
      "op": "node.add.shape",
      "id": "HarborBody",
      "name": "导标塔身",
      "position": [
        8,
        1.92,
        43
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 0.55,
        "height": 2.1
      },
      "material": {
        "color": "#e43c23"
      },
      "minDetail": 1
    },
    {
      "op": "node.add.shape",
      "id": "HarborLine",
      "name": "白色反光带",
      "position": [
        8,
        1.9,
        43
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 0.565,
        "height": 0.62
      },
      "material": {
        "color": "#fff5da"
      },
      "minDetail": 1
    },
    {
      "op": "node.add.shape",
      "id": "HarborCap",
      "name": "灯架平台",
      "position": [
        8,
        3.02,
        43
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 0.82,
        "height": 0.2
      },
      "material": {
        "color": "#203141"
      },
      "minDetail": 1
    },
    {
      "op": "node.add.shape",
      "id": "HarborLamp",
      "name": "信号灯",
      "position": [
        8,
        3.42,
        43
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 0.45,
        "height": 0.6
      },
      "material": {
        "color": "#ffda76"
      },
      "minDetail": 1
    },
    {
      "op": "node.add.shape",
      "id": "HarborTop",
      "name": "灯罩",
      "position": [
        8,
        3.79,
        43
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 0.55,
        "height": 0.16
      },
      "material": {
        "color": "#243446"
      },
      "minDetail": 2
    },
    {
      "op": "node.add.shape",
      "name": "灯架立杆 1",
      "id": "HarborBar0",
      "position": [
        8.53,
        3.42,
        43
      ],
      "shape": {
        "kind": "cylinder",
        "height": 0.69,
        "radius": 0.036
      },
      "material": {
        "color": "#222d3e"
      },
      "minDetail": 3
    },
    {
      "op": "node.add.shape",
      "name": "灯架立杆 2",
      "id": "HarborBar1",
      "position": [
        8.265,
        3.42,
        43.45899346400575
      ],
      "shape": {
        "kind": "cylinder",
        "height": 0.69,
        "radius": 0.036
      },
      "material": {
        "color": "#222d3e"
      },
      "minDetail": 3
    },
    {
      "op": "node.add.shape",
      "name": "灯架立杆 3",
      "id": "HarborBar2",
      "position": [
        7.735,
        3.42,
        43.45899346400575
      ],
      "shape": {
        "kind": "cylinder",
        "height": 0.69,
        "radius": 0.036
      },
      "material": {
        "color": "#222d3e"
      },
      "minDetail": 3
    },
    {
      "op": "node.add.shape",
      "name": "灯架立杆 4",
      "id": "HarborBar3",
      "position": [
        7.47,
        3.42,
        43
      ],
      "shape": {
        "kind": "cylinder",
        "height": 0.69,
        "radius": 0.036
      },
      "material": {
        "color": "#222d3e"
      },
      "minDetail": 3
    },
    {
      "op": "node.add.shape",
      "name": "灯架立杆 5",
      "id": "HarborBar4",
      "position": [
        7.734999999999999,
        3.42,
        42.54100653599425
      ],
      "shape": {
        "kind": "cylinder",
        "height": 0.69,
        "radius": 0.036
      },
      "material": {
        "color": "#222d3e"
      },
      "minDetail": 3
    },
    {
      "op": "node.add.shape",
      "name": "灯架立杆 6",
      "id": "HarborBar5",
      "position": [
        8.265,
        3.42,
        42.54100653599425
      ],
      "shape": {
        "kind": "cylinder",
        "height": 0.69,
        "radius": 0.036
      },
      "material": {
        "color": "#222d3e"
      },
      "minDetail": 3
    },
    {
      "op": "camera.add",
      "id": "HarborCam",
      "name": "掠海环绕",
      "position": [
        -9,
        6,
        59
      ],
      "lookAt": [
        8,
        1.9,
        43
      ],
      "camera": {
        "fov": 42
      }
    },
    {
      "op": "timeline.set",
      "duration": 23,
      "shots": [
        {
          "camera": "follow-camera",
          "start": 0,
          "end": 15,
          "name": "跟拍海鸥"
        },
        {
          "camera": "HarborCam",
          "start": 15,
          "end": 23,
          "name": "绕行航标"
        }
      ]
    },
    {
      "op": "camera.rig",
      "id": "HarborCam",
      "aim": "HarborBody",
      "path": {
        "points": [
          [
            -9,
            6,
            59
          ],
          [
            1,
            3.5,
            56
          ],
          [
            9,
            2.7,
            54
          ],
          [
            16,
            3.8,
            50
          ]
        ],
        "smooth": true
      },
      "follow": {
        "start": 15,
        "end": 23
      }
    }
  ]
};
export const lighthouse = {
  "title": "海边小灯塔｜8秒平滑推进跟拍",
  "operations": [
    {
      "op": "stage.set",
      "background": "#a9d5e8",
      "ambient": 1
    },
    {
      "op": "node.add.shape",
      "id": "sea",
      "name": "海面",
      "position": [
        0,
        -0.3,
        0
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 60,
        "height": 0.4
      },
      "material": {
        "color": "#438ca8"
      }
    },
    {
      "op": "node.add.shape",
      "id": "island",
      "name": "礁石地基",
      "position": [
        0,
        0.1,
        0
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 3.2,
        "height": 0.5
      },
      "material": {
        "color": "#78878a"
      }
    },
    {
      "op": "node.add.shape",
      "id": "base",
      "name": "灯塔基座",
      "position": [
        0,
        0.55,
        0
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 1.35,
        "height": 0.4
      },
      "material": {
        "color": "#465568"
      }
    },
    {
      "op": "node.add.shape",
      "id": "tower",
      "name": "灯塔主体",
      "position": [
        0,
        2.75,
        0
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 1,
        "height": 4
      },
      "material": {
        "color": "#f5f0e4"
      }
    },
    {
      "op": "node.add.shape",
      "id": "band1",
      "name": "下部红色标识带",
      "position": [
        0,
        1.55,
        0
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 1.015,
        "height": 0.55
      },
      "material": {
        "color": "#c83e35"
      }
    },
    {
      "op": "node.add.shape",
      "id": "band2",
      "name": "上部红色标识带",
      "position": [
        0,
        3.6,
        0
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 1.015,
        "height": 0.55
      },
      "material": {
        "color": "#c83e35"
      }
    },
    {
      "op": "node.add.shape",
      "id": "deck",
      "name": "观景平台",
      "position": [
        0,
        4.85,
        0
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 1.28,
        "height": 0.2
      },
      "material": {
        "color": "#34485b"
      }
    },
    {
      "op": "node.add.shape",
      "id": "lamp",
      "name": "暖黄色灯室",
      "position": [
        0,
        5.45,
        0
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 0.72,
        "height": 1
      },
      "material": {
        "color": "#ffda79"
      }
    },
    {
      "op": "node.add.shape",
      "id": "rim",
      "name": "灯室顶沿",
      "position": [
        0,
        6,
        0
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 0.88,
        "height": 0.12
      },
      "material": {
        "color": "#34485b"
      }
    },
    {
      "op": "node.add.shape",
      "id": "roof",
      "name": "红色圆锥塔顶",
      "position": [
        0,
        6.53,
        0
      ],
      "shape": {
        "kind": "cone",
        "radius": 1.02,
        "height": 0.94
      },
      "material": {
        "color": "#b8322c"
      }
    },
    {
      "op": "node.add.shape",
      "id": "spire",
      "name": "塔顶避雷针",
      "position": [
        0,
        7.12,
        0
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 0.035,
        "height": 0.4
      },
      "material": {
        "color": "#34485b"
      },
      "minDetail": 2
    },
    {
      "op": "node.add.shape",
      "id": "post1",
      "name": "灯室前立柱",
      "position": [
        0,
        5.45,
        0.72
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 0.045,
        "height": 1
      },
      "material": {
        "color": "#34485b"
      },
      "minDetail": 2
    },
    {
      "op": "node.add.shape",
      "id": "post2",
      "name": "灯室后立柱",
      "position": [
        0,
        5.45,
        -0.72
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 0.045,
        "height": 1
      },
      "material": {
        "color": "#34485b"
      },
      "minDetail": 2
    },
    {
      "op": "node.add.shape",
      "id": "post3",
      "name": "灯室左立柱",
      "position": [
        -0.72,
        5.45,
        0
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 0.045,
        "height": 1
      },
      "material": {
        "color": "#34485b"
      },
      "minDetail": 2
    },
    {
      "op": "node.add.shape",
      "id": "post4",
      "name": "灯室右立柱",
      "position": [
        0.72,
        5.45,
        0
      ],
      "shape": {
        "kind": "cylinder",
        "radius": 0.045,
        "height": 1
      },
      "material": {
        "color": "#34485b"
      },
      "minDetail": 2
    },
    {
      "op": "light.add",
      "id": "sun",
      "position": [
        6,
        12,
        8
      ],
      "lookAt": [
        0,
        3,
        0
      ],
      "light": {
        "kind": "directional",
        "intensity": 2,
        "color": "#fff2df"
      }
    },
    {
      "op": "camera.add",
      "id": "cam1",
      "name": "灯塔推进跟拍机位",
      "position": [
        6,
        5.2,
        19
      ],
      "lookAt": [
        0,
        2.75,
        0
      ],
      "camera": {
        "fov": 45
      }
    },
    {
      "op": "camera.rig",
      "id": "cam1",
      "path": {
        "points": [
          [
            6,
            5.2,
            19
          ],
          [
            4.5,
            4.6,
            15
          ],
          [
            3,
            4,
            11.5
          ]
        ],
        "smooth": true
      },
      "aim": "tower",
      "follow": {
        "start": 0,
        "end": 8
      }
    },
    {
      "op": "timeline.set",
      "duration": 8,
      "shots": [
        {
          "camera": "cam1",
          "start": 0,
          "end": 8
        }
      ]
    },
    {
      "op": "camera.activate",
      "id": "cam1"
    }
  ]
};
